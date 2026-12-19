import { sql } from '@payloadcms/db-postgres'
import type { Endpoint, PayloadRequest } from 'payload'
import { z } from 'zod'
import { ownerRequest, reply } from '../owner-request'
import { txRows } from './db'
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
const request = z.union([
  z.strictObject({
    action: z.literal('invite'),
    agentId: id,
    mode,
    entryIds: z.array(id).min(1).max(500),
  }),
  z.strictObject({ action: z.literal('revoke'), agentId: id }),
])
const invitation = z.strictObject({
  run: z.uuid(),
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

const invite = async (req: PayloadRequest, input: z.infer<typeof request>) =>
  serialized(req, async () => {
    await lock(req, input.agentId)
    await closeInvitations(req, input.agentId)
    if (input.action === 'revoke') return { ok: true }
    const rows = await originals(req, input.entryIds)
    if (rows.size !== input.entryIds.length) return unavailable()
    const run = await permit()
    const expires = Date.now() + 30 * 60_000
    await save(req, input.agentId, {
      run,
      expires,
      mode: input.mode,
      remaining: 200,
      windows: [],
      dependencies: input.entryIds.map((entryId) => snapshot(rows.get(entryId) ?? unavailable())),
    })
    return { run, expires }
  })

export const invitationEndpoint: Endpoint = {
  path: '/archive/invitation',
  method: 'post',
  handler: ownerRequest(request, invite, () => reply({ error: 'Unavailable' }, 409)),
}

function activeGrant(value: unknown, run: string | undefined) {
  const parsed = invitation.safeParse(value)
  if (!parsed.success) return unavailable()
  const grant = parsed.data
  if (run !== undefined && grant.run !== run) return unavailable()
  return grant
}

const usable = (grant: Invitation) =>
  grant.remaining > 0 && permitted(grant.run) && grant.expires > Date.now()

async function invitedOriginals(req: PayloadRequest, grant: Invitation) {
  if (!usable(grant)) return unavailable()
  const rows = await originals(
    req,
    grant.dependencies.map((item) => item.id),
  )
  if (!current(rows, grant.dependencies)) return unavailable()
  return rows
}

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
    if (grant.expires <= Date.now()) return unavailable()
    if (finish || !grant.remaining) await closeInvitations(req, agentId)
    else await save(req, agentId, grant)
    return result
  })
