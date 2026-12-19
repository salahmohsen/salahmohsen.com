import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import type { Endpoint, PayloadRequest } from 'payload'
import { z } from 'zod'
import { ownerRequest, reply } from '../owner-request'
import { readRows, txRows } from './db'
import { digest } from './engine'
import { ArchiveToolError } from './tool-response'
import {
  current,
  manifest,
  originals,
  serialized,
  snapshot,
  unavailable,
  type Original,
} from './originals'
import { permit, permitted, revoke } from './permits'

const id = z.int().positive()
const mode = z.enum(['read', 'discover'])
const entries = z.array(id).min(1).max(500)
const binding = { agentId: id, binding: z.uuid() }
export const category = z.enum(['claims', 'connections', 'discoveries', 'sources'])
const request = z.union([
  z.strictObject({
    action: z.literal('prepare'),
    ...binding,
    mode,
    entryIds: entries,
    knowledge: z.array(category).max(category.options.length).default([]),
  }),
  z.strictObject({
    action: z.enum(['begin', 'status', 'cancel']),
    ...binding,
    operation: z.uuid(),
  }),
  z.strictObject({
    action: z.literal('invite'),
    agentId: id,
    mode,
    entryIds: entries,
  }),
  z.strictObject({ action: z.literal('revoke'), agentId: id }),
])
const invitation = z.strictObject({
  run: z.uuid(),
  handoff: z
    .strictObject({
      operation: z.uuid(),
      proof: z.string(),
      pending: z.boolean(),
      knowledge: z.array(category),
    })
    .optional(),
  mode,
  expires: z.int(),
  remaining: z.int(),
  dependencies: manifest,
  windows: z.array(z.strictObject({ entryId: id, start: z.int(), end: z.int() })),
})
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

const resume = async (
  req: PayloadRequest,
  input: Extract<Request, { operation: string }>,
  value: unknown,
) => {
  const grant = invitation.parse(value)
  const handoff = grant.handoff
  if (!handoff || handoff.operation !== input.operation || handoff.proof !== digest(input.binding))
    return unavailable()
  if (input.action === 'cancel') {
    await closeInvitations(req, input.agentId)
    return { status: 'closed' }
  }
  try {
    await invitedOriginals(req, grant)
  } catch (error) {
    if (error instanceof ArchiveToolError) return { status: error.code }
    throw error
  }
  if (handoff.pending) {
    if (input.action === 'status') return { status: 'pending' }
    handoff.pending = false
    await save(req, input.agentId, grant)
  }
  return { status: 'active', run: grant.run, expires: grant.expires, remaining: grant.remaining }
}

const invite = async (req: PayloadRequest, input: Request) =>
  serialized(req, async () => {
    const agent = await lock(req, input.agentId)
    if ('operation' in input) return resume(req, input, agent.invitation)
    if (input.action === 'revoke') {
      await closeInvitations(req, input.agentId)
      return { ok: true }
    }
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

export const invitationEndpoint: Endpoint = {
  path: '/archive/invitation',
  method: 'post',
  handler: ownerRequest(request, invite, () => reply({ error: 'Unavailable' }, 409)),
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
  grant.remaining > 0 && permitted(grant.run) && grant.expires > Date.now()

const checkExpiry = (grant: Invitation) => {
  if (grant.expires <= Date.now()) throw new ArchiveToolError('expired', { retry: false })
}

async function invitedOriginals(req: PayloadRequest, grant: Invitation) {
  if (!usable(grant))
    throw new ArchiveToolError(grant.expires <= Date.now() ? 'expired' : 'grant_ended', {
      retry: false,
    })
  const rows = await originals(
    req,
    grant.dependencies.map((item) => item.id),
  )
  if (!current(rows, grant.dependencies)) throw new ArchiveToolError('stale', { retry: false })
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
    const rows = await invitedOriginals(req, grant)
    grant.remaining--
    const result = await work(grant, rows)
    checkExpiry(grant)
    if (finish || !grant.remaining) await closeInvitations(req, agentId)
    else await save(req, agentId, grant)
    return result
  })
