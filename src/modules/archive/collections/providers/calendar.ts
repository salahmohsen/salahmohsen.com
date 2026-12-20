import { sql } from '@payloadcms/db-postgres'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import type { Endpoint, PayloadRequest } from 'payload'
import { z } from 'zod'
import { calendarPath, type CalendarStatus } from '../../model/calendar'
import { permit, permitted, revoke } from '../access/permits'
import { inTransaction, txRows } from '../db'
import { digest } from '../knowledge/engine'
import { denied, ownerRequest, reply } from '../owner-request'
import {
  calendarView,
  delivery,
  fingerprint,
  reconcileWindow,
  type CalendarWindow,
} from './calendar-window'
import { writeState } from './reconcile'

const slot = 'archive:google-calendar'
const header = 'x-brain-calendar'
const control = z.union([
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('disconnect') }),
  z.strictObject({ action: z.literal('allow'), calendar: fingerprint }),
])
type Grant = {
  owner: number
  calendar: string
  revision: string
  keyHash: string
  window?: CalendarWindow
}

const failed = () => reply({ error: 'Calendar unavailable' }, 409)

function locked<T>(req: PayloadRequest, work: (grant?: Grant) => Promise<T>) {
  return inTransaction(req, async () => {
    await txRows(req, sql`SELECT pg_advisory_xact_lock(hashtext(${slot}))`)
    const { rows } = await txRows<{ data: Grant }>(
      req,
      sql`SELECT data FROM payload_kv WHERE key=${slot} FOR UPDATE`,
    )
    return work(rows[0]?.data)
  })
}

async function verifyOwner(req: PayloadRequest, owner: number) {
  const user = req.user
  if (user?.collection !== 'users' || user.id !== owner || !('_sid' in user))
    throw new Error('Owner required')
  const { rows } = await txRows(
    req,
    sql`SELECT 1 FROM users_sessions WHERE _parent_id=${owner} AND _uuid=${user._sid} AND expires_at>clock_timestamp() FOR SHARE`,
  )
  if (!rows.length) throw new Error('Session expired')
}

function status(grant?: Grant) {
  if (!grant) return { state: 'off' } as const
  if (!permitted(grant.revision)) return { state: 'blocked' } as const
  return {
    state: 'allowed',
    fingerprint: grant.calendar.slice(0, 12),
    view: grant.window && calendarView(grant.window),
  } satisfies CalendarStatus
}

function manage(owner: number) {
  return ownerRequest(
    control,
    async (req, input) => {
      if (!owner && input.action === 'status') return { state: 'unconfigured' }
      if (!req.headers.has('cookie') || req.headers.has('authorization') || req.headers.has(header))
        throw new Error('Session required')
      return locked(req, async (grant) => {
        await verifyOwner(req, owner)
        if (grant && grant.owner !== owner) throw new Error('Different owner')
        if (input.action === 'status') return status(grant)
        if (input.action === 'disconnect') {
          if (grant) await revoke(grant.revision)
          await txRows(req, sql`DELETE FROM payload_kv WHERE key=${slot}`)
          return status()
        }
        if (grant) throw new Error('Already connected')
        const key = randomBytes(32).toString('hex')
        const next = {
          owner,
          calendar: input.calendar,
          revision: await permit(),
          keyHash: digest(key),
        }
        await writeState(req, slot, next)
        return { ...status(next), key }
      })
    },
    failed,
  )
}

function intake(owner: number) {
  return async (req: PayloadRequest) => {
    const key = fingerprint.safeParse(req.headers.get(header))
    if (
      !owner ||
      !key.success ||
      req.user ||
      ['cookie', 'origin', 'authorization'].some((name) => req.headers.has(name))
    )
      return denied()
    const media = req.headers.get('content-type')?.split(';')[0]?.trim()
    if (media !== 'application/json' || !req.json) return reply({ error: 'JSON required' }, 415)
    const parsed = delivery.safeParse(await req.json().catch(() => null))
    if (!parsed.success) return reply({ error: 'Invalid window' }, 400)
    try {
      return await locked(req, async (grant) => {
        if (
          !grant ||
          grant.owner !== owner ||
          !timingSafeEqual(Buffer.from(grant.keyHash), Buffer.from(digest(key.data))) ||
          grant.calendar !== parsed.data.calendar ||
          !permitted(grant.revision)
        )
          return denied()
        const window = reconcileWindow(parsed.data, grant.window)
        if (!window) return failed()
        if (window !== grant.window) await writeState(req, slot, { ...grant, window })
        return reply({ ok: true })
      })
    } catch {
      return failed()
    }
  }
}

export function calendarEndpoints(owner: number) {
  return [
    { path: calendarPath, method: 'post', handler: manage(owner) },
    { path: calendarPath + '/window', method: 'post', handler: intake(owner) },
  ] satisfies Endpoint[]
}
