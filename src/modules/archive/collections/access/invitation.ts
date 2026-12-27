import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { createPayloadRequest, type Endpoint, type Payload, type PayloadRequest } from 'payload'
import { z } from 'zod'
import {
  destination,
  request,
  chatDecision,
  invitationPath,
  type ChatDecision,
  type ChatInvitation,
} from '../../model/invitation'
import { ownerRequest, reply } from '../owner-request'
import { readRows, txRows } from '../db'
import { digest } from '../knowledge/engine'
import { boundGrant, chatModeAllowed, invitation } from './invitation-grant'
import { ArchiveToolError } from '../error'
import {
  scopedOriginals,
  originals,
  serialized,
  snapshot,
  unavailable,
  type Original,
} from './originals'
import { permit, permitted, revoke } from './permits'

export type Invitation = z.infer<typeof invitation>

const lock = async (req: PayloadRequest, agentId: number) => {
  const {
    rows: [agent],
  } = await txRows<{ invitation: unknown }>(
    req,
    sql`
    SELECT invitation FROM agents WHERE id=${agentId} AND scoped_reader FOR UPDATE`,
  )
  return agent ?? unavailable()
}

export const visibleGrant = (purpose: 'finish' | 'knowledge') => async (req: PayloadRequest) => {
  const [row] = await readRows<{ grant: unknown }>(
    req,
    sql`SELECT invitation AS grant FROM agents WHERE id=${req.user!.id} AND scoped_reader`,
  )
  const grant = invitation.safeParse(row?.grant)
  if (!grant.success || grant.data.handoff?.pending || !usable(grant.data)) return false
  return purpose === 'finish'
    ? !grant.data.handoff || grant.data.mode === 'discover'
    : Boolean(grant.data.handoff?.knowledge.length)
}

export const closeInvitations = async (req: PayloadRequest, agentId?: number) => {
  const { rows } = await txRows<{ run: string }>(
    req,
    sql`
    SELECT invitation->>'run' AS run FROM agents WHERE invitation IS NOT NULL
    AND ${agentId === undefined ? sql`TRUE` : sql`id=${agentId}`} FOR UPDATE`,
  )
  if (!rows.length) return
  await Promise.all(rows.map(({ run }) => revoke(run)))
  await txRows(
    req,
    sql`UPDATE agents SET invitation=NULL WHERE invitation->>'run' IN ${rows.map((row) => row.run)}`,
  )
}

const save = async (req: PayloadRequest, agentId: number, grant: Invitation) => {
  await txRows(
    req,
    sql`UPDATE agents SET invitation=${JSON.stringify(grant)}::jsonb WHERE id=${agentId}`,
  )
}

type Request = z.output<typeof request>
const chatTarget = destination.omit({ review: true })
type Target = z.infer<typeof chatTarget>

const resume = async (
  req: PayloadRequest,
  input: Extract<Request, { operation: string }>,
  value: unknown,
  target?: Target,
) => {
  const { grant, handoff } = boundGrant(value, input, target)
  if (input.action === 'cancel') {
    await closeInvitations(req, input.agentId)
    return { status: 'closed' }
  }
  try {
    await invitedOriginals(req, grant, input.agentId)
  } catch (error) {
    if (error instanceof ArchiveToolError) return { status: error.code }
    throw error
  }
  if (handoff.pending) {
    if (handoff.destination || input.action === 'status') return { status: 'pending' }
    handoff.pending = false
    await save(req, input.agentId, grant)
  }
  return { status: 'active', run: grant.run, expires: grant.expires, remaining: grant.remaining }
}

async function revokeCurrent(req: PayloadRequest, agentId: number, value: unknown) {
  const chat = invitation.safeParse(value).data?.handoff?.destination
  if (chat && chat.ownerId !== req.user?.id) return unavailable()
  await closeInvitations(req, agentId)
  return { ok: true }
}

const reviewDestination = (target?: Target) => target && { ...target, review: randomUUID() }

const invite = async (req: PayloadRequest, input: Request, target?: Target) =>
  serialized(req, async () => {
    const agent = await lock(req, input.agentId)
    if ('operation' in input) return resume(req, input, agent.invitation, target)
    if (input.action === 'revoke') return revokeCurrent(req, input.agentId, agent.invitation)
    if (agent.invitation) {
      const previous = invitation.parse(agent.invitation)
      if ((previous.handoff || input.action === 'prepare') && usable(previous)) return unavailable()
    }
    const rows = await originals(req, input.entryIds)
    if (rows.size !== input.entryIds.length) return unavailable()
    const handoff =
      input.action === 'prepare'
        ? {
            operation: randomUUID(),
            destination: reviewDestination(target),
            proof: digest(input.binding),
            pending: true,
            knowledge: input.knowledge,
          }
        : undefined
    await closeInvitations(req, input.agentId)
    const run = await permit()
    const expires = Date.now() + 30 * 60_000
    await save(req, input.agentId, {
      run,
      handoff,
      expires,
      mode: input.mode,
      remaining: 200,
      windows: [],
      dependencies: input.entryIds.map((entryId) => snapshot(rows.get(entryId) ?? unavailable())),
    })
    return handoff ? { operation: handoff.operation, expires } : { run, expires }
  })

export function chatChannel(payload: Payload, ownerId: number, chat: string) {
  const target = chatTarget.parse({ ownerId, chat })
  return async (body: object) => {
    const input = request.parse(body)
    if (input.action === 'invite' || input.action === 'revoke') return unavailable()
    if (input.action === 'prepare' && (input.knowledge.length || !chatModeAllowed(input.mode)))
      return unavailable()
    const req = await createPayloadRequest({ payload })
    return reply(await invite(req, input, target))
  }
}

const chatList = async (req: PayloadRequest) => {
  const { rows } = await txRows<{ id: number; invitation: unknown }>(
    req,
    sql`
    SELECT id, invitation FROM agents WHERE scoped_reader
    AND invitation->'handoff'->'destination'->>'ownerId'=${String(req.user!.id)} ORDER BY id`,
  )
  return rows.map((row) => {
    const grant = invitation.parse(row.invitation)
    const handoff = grant.handoff ?? unavailable()
    const { chat, review } = handoff.destination ?? unavailable()
    return {
      review,
      chat,
      agentId: row.id,
      mode: grant.mode,
      expires: grant.expires,
      entryIds: grant.dependencies.map((d) => d.id),
      status: !usable(grant) ? 'ended' : handoff.pending ? 'pending' : 'active',
    } satisfies ChatInvitation
  })
}

const decide = async (req: PayloadRequest, input: ChatDecision) => {
  if (req.headers.has('authorization') || !req.headers.has('cookie')) return unavailable()
  return serialized(req, async () => {
    if (input.action === 'chats') return chatList(req)
    const grant = invitation.parse((await lock(req, input.agentId)).invitation)
    const handoff = grant.handoff
    if (
      handoff?.destination?.ownerId !== req.user!.id ||
      handoff.destination.review !== input.review
    )
      return unavailable()
    if (input.action === 'withdraw') await closeInvitations(req, input.agentId)
    else {
      if (!handoff.pending || input.allowSuggestion !== (grant.mode === 'discover'))
        return unavailable()
      await invitedOriginals(req, grant, input.agentId)
      handoff.pending = false
      await save(req, input.agentId, grant)
    }
    return chatList(req)
  })
}

export const invitationEndpoint: Endpoint = {
  path: invitationPath,
  method: 'post',
  handler: ownerRequest(
    'invitation',
    z.union([request, chatDecision]),
    (req, input) =>
      'binding' in input || input.action === 'invite' || input.action === 'revoke'
        ? invite(req, input)
        : decide(req, input),
    () => reply({ error: 'Unavailable' }, 409),
  ),
}

function activeGrant(value: unknown, run: string | undefined) {
  if (value === null)
    throw new ArchiveToolError(run ? 'grant_ended' : 'no_invitation', { retry: false })
  const parsed = invitation.safeParse(value)
  if (!parsed.success) return unavailable()
  const grant = parsed.data
  const legacyScope = !grant.handoff && run === undefined
  if (grant.handoff?.pending || (!legacyScope && grant.run !== run)) return unavailable()
  return grant
}

const usable = (grant: Invitation) =>
  grant.remaining > 0 &&
  permitted(grant.run) &&
  grant.expires > Date.now() &&
  (!grant.handoff?.destination || chatModeAllowed(grant.mode))

const checkExpiry = (grant: Invitation) => {
  if (grant.expires <= Date.now()) throw new ArchiveToolError('expired', { retry: false })
}

async function invitedOriginals(req: PayloadRequest, grant: Invitation, agent: number) {
  if (!usable(grant))
    throw new ArchiveToolError(grant.expires <= Date.now() ? 'expired' : 'grant_ended', {
      retry: false,
    })
  const rows = await scopedOriginals(req, {
    actor: { agent },
    workspace: 'personal',
    environment: 'invitation',
    purpose: grant.mode,
    scope: grant.dependencies,
    revision: grant.run,
  })
  checkExpiry(grant)
  return rows
}

export const closeInvitation = (req: PayloadRequest, run: string) =>
  serialized(req, async () => {
    const agentId = req.user!.id
    activeGrant((await lock(req, agentId)).invitation, run)
    await closeInvitations(req, agentId)
    return { status: 'closed' }
  })

export const invited = (
  req: PayloadRequest,
  run: string | undefined,
  work: (
    grant: Invitation,
    rows: Map<number, Original>,
  ) => Record<string, unknown> | Promise<Record<string, unknown>>,
  finish = false,
) =>
  serialized(req, async () => {
    const agentId = req.user!.id
    const agent = await lock(req, agentId)
    const grant = activeGrant(agent.invitation, run)
    const rows = await invitedOriginals(req, grant, agentId)
    grant.remaining--
    const result = await work(grant, rows)
    checkExpiry(grant)
    if (finish || !grant.remaining) await closeInvitations(req, agentId)
    else await save(req, agentId, grant)
    return result
  })
