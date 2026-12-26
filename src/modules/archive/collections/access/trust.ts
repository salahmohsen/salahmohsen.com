import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'
import { environment, scope, type Control, type Environment } from '../../model/conversation'
import { webGrant } from '../../model/web-access'
import { inOrder, readRows, txRows } from '../db'
import { ConversationError } from '../error'
import { digest } from '../knowledge/engine'
import { serialized, scopedOriginals, snapshot, unavailable } from './originals'
import { permit, permitted, revoke } from './permits'

const grant = z.strictObject({
  owner: z.int().positive(),
  environment,
  destination: z.string(),
  revision: z.uuid(),
  scope,
  web: webGrant.optional(),
})
type Grant = z.infer<typeof grant>
export type Principal = {
  owner: number
  environment: Environment
  destination: string
  session: string
  reader?: number
  verify: () => Promise<void>
}
const slot = (owner: number, host: Environment) => 'archive:conversation:' + owner + ':' + host

async function load(req: PayloadRequest, owner: number, host: Environment) {
  const { rows } = await txRows<{ data: unknown }>(
    req,
    sql`SELECT data FROM payload_kv WHERE key=${slot(owner, host)} FOR UPDATE`,
  )
  if (!rows[0]) return null
  const active = grant.parse(rows[0].data)
  if (active.owner !== owner || active.environment !== host) return unavailable()
  return active
}

async function verify(req: PayloadRequest, actor: Principal) {
  await actor.verify()
  if (actor.environment !== 'dashboard' && req.user?.collection !== 'users') return
  const sid = req.user && '_sid' in req.user ? req.user._sid : undefined
  if (typeof sid !== 'string') return unavailable()
  const { rows } = await txRows<{ expires: string }>(
    req,
    sql`SELECT expires_at AS expires FROM users_sessions
       WHERE _parent_id=${actor.owner} AND _uuid=${sid} FOR SHARE`,
  )
  if (!rows[0] || !(Date.parse(rows[0].expires) > Date.now())) return unavailable()
}

export const status = (req: PayloadRequest, actor: Principal, host: Environment) =>
  serialized(req, async () => {
    const active = await load(req, actor.owner, host)
    await verify(req, actor)
    return active && permitted(active.revision) ? active : null
  })

type Change = Pick<Grant, 'scope' | 'destination'> | Extract<Control, { action: 'web' }>

function update(prior: Grant | null, change: Change) {
  if (!('feature' in change)) {
    if (prior?.destination === change.destination && permitted(prior.revision))
      return { ...change, web: prior.web }
    return change
  }
  if (!prior || !permitted(prior.revision)) return unavailable()
  const web = { links: false, search: false, ...prior.web, [change.feature]: change.enabled }
  return {
    scope: prior.scope,
    destination: prior.destination,
    web: web.links || web.search ? web : undefined,
  }
}

export const setTrust = (
  req: PayloadRequest,
  actor: Principal,
  host: Environment,
  change?: Change,
) =>
  serialized(req, async () => {
    if (actor.environment !== 'dashboard') return unavailable()
    const prior = await load(req, actor.owner, host)
    await verify(req, actor)
    const choice = change && update(prior, change)
    if (prior) await revoke(prior.revision)
    const key = slot(actor.owner, host)
    if (!choice) {
      await txRows(req, sql`DELETE FROM payload_kv WHERE key=${key}`)
      return
    }
    const next = grant.parse({
      ...choice,
      owner: actor.owner,
      environment: host,
      revision: await permit(),
    })
    await txRows(
      req,
      sql`INSERT INTO payload_kv(key,data) VALUES (${key},${JSON.stringify(next)}::jsonb)
 ON CONFLICT (key) DO UPDATE SET data=excluded.data`,
    )
  })

async function stillAuthorized(req: PayloadRequest, actor: Principal, permission: Grant) {
  await actor.verify()
  const rows = await readRows(
    req,
    sql`
    SELECT 1 FROM payload_kv WHERE key=${slot(actor.owner, actor.environment)}
      AND data=${JSON.stringify(permission)}::jsonb
      AND EXISTS (SELECT 1 FROM users WHERE id=${actor.owner})`,
  )
  return rows.length === 1 && permitted(permission.revision)
}

async function readerRevision(req: PayloadRequest, actor: Principal) {
  if (actor.environment === 'dashboard') return null
  if (!actor.reader) return unavailable()
  const { rows } = await txRows<{ revision: string }>(
    req,
    sql`SELECT xmin::text AS revision FROM agents WHERE id=${actor.reader} AND scoped_reader FOR SHARE`,
  )
  return rows[0]?.revision ?? unavailable()
}

export function trustedRead(req: PayloadRequest, actor: Principal, deadline: number) {
  return serialized(
    req,
    async () => {
      const { owner, environment: host, destination, session } = actor
      const permission = await load(req, owner, host)
      if (!permission || permission.destination !== destination || !permitted(permission.revision))
        throw new ConversationError('access')
      const { rows: accounts } = await txRows(
        req,
        sql`SELECT id FROM users WHERE id=${owner} FOR SHARE`,
      )
      if (!accounts.length) return unavailable()
      const access = {
        actor: { owner },
        workspace: 'personal',
        environment: host,
        purpose: 'read',
        scope: permission.scope,
        revision: permission.revision,
      } as const
      const [reader, rows] = await inOrder([
        () => readerRevision(req, actor),
        () => scopedOriginals(req, access),
      ])
      await verify(req, actor)
      if (!permitted(permission.revision)) return unavailable()
      const version = digest([access, session, reader, Array.from(rows.values(), snapshot)])
      return {
        version,
        rows,
        scope: permission.scope,
        web: permission.web,
        stillAuthorized: async () =>
          (await stillAuthorized(req, actor, permission)) && Date.now() < deadline,
      }
    },
    deadline,
  )
}
