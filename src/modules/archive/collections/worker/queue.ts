import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'
import { txRows } from '../mcp/db'
import { serialized, unavailable } from '../mcp/originals'
import { digest } from '../mcp/engine'
import { lockSeedScoring } from '../mcp/score-creative-seeds'
import { packet, commit } from './reading'

const slot = 'archive:worker'
const permissions = {
  astra: z.boolean(),
  voyage: z.boolean(),
  exclude: z.array(z.int().positive()).max(500).optional(),
}
export const controlInput = z.union([
  z.strictObject({ action: z.enum(['activate', 'resume']), ...permissions }),
  z.strictObject({ action: z.enum(['status', 'pause']) }),
])
type Lease = { ticket: string; expires: number; focus: number; ids: number[]; revision: string }
type State = {
  exclude: number[]
  astra: boolean
  voyage: boolean
  done: Record<string, string[]>
  attempts: Record<string, number>
  day: string
  used: number
  last: number
  lease?: Lease
}

const load = async (req: PayloadRequest) => {
  const { rows } = await txRows<{ data: State }>(
    req,
    sql`SELECT data FROM payload_kv WHERE key=${slot} FOR UPDATE`,
  )
  return rows[0]?.data
}

const save = async (req: PayloadRequest, state: State) => {
  await txRows(
    req,
    sql`INSERT INTO payload_kv (key,data) VALUES (${slot},${JSON.stringify(state)}::jsonb)
 ON CONFLICT (key) DO UPDATE SET data=excluded.data`,
  )
}

const fingerprints = async (req: PayloadRequest) => {
  const { rows } = await txRows<{
    id: number
    fingerprint: string
    eligible: boolean
    imported: boolean
  }>(
    req,
    sql`
 SELECT id,processing_content_fingerprint AS fingerprint,processing_import_ref IS NOT NULL AS imported,
 (deleted_at IS NULL AND kind IN ('diary','reflection','note','poem') AND btrim(body_text)<>''
 AND processing_last_extracted_fingerprint IS DISTINCT FROM processing_content_fingerprint) AS eligible
 FROM entries WHERE processing_content_fingerprint IS NOT NULL ORDER BY updated_at,id`,
  )
  return rows
}

const day = () => new Date().toISOString().slice(0, 10)
const baseline = async (req: PayloadRequest) => {
  const rows = await fingerprints(req)
  return {
    exclude: [],
    astra: false,
    voyage: false,
    done: Object.fromEntries(rows.map((r) => [r.id, [r.fingerprint]])),
    attempts: {},
    day: day(),
    used: 0,
    last: 0,
  }
}

const status = (state: State) => ({
  active: state.astra && state.voyage,
  exclude: state.exclude,
  astra: state.astra,
  voyage: state.voyage,
  day: state.day,
  used: state.used,
  held: Object.values(state.attempts).filter((n) => n >= 3).length,
})

export const control = (req: PayloadRequest, input: z.infer<typeof controlInput>) =>
  serialized(req, async () => {
    const prior = await load(req)
    if (input.action === 'status') return prior ? status(prior) : { active: false }
    if (input.action === 'activate' && prior) return unavailable()
    const state: State =
      input.action === 'activate' ? await baseline(req) : (prior ?? unavailable())
    const permissions =
      'astra' in input ? input : { astra: false, voyage: false, exclude: undefined }
    state.astra = permissions.astra
    state.voyage = permissions.voyage
    state.exclude = permissions.exclude ?? state.exclude
    delete state.lease
    await save(req, state)
    return status(state)
  })

const pending = (
  state: State,
  { id, fingerprint, eligible, imported }: Awaited<ReturnType<typeof fingerprints>>[number],
) => eligible && !state.done[id]?.includes(fingerprint) && (!imported || state.done[id])

const issue = async (req: PayloadRequest, state: State) => {
  const excluded = new Set(state.exclude)
  const entries = (await fingerprints(req)).filter((r) => !excluded.has(r.id))
  const context = entries.filter((r) => state.done[r.id]?.includes(r.fingerprint)).map((r) => r.id)
  for (const { id, fingerprint } of entries.filter((row) => pending(state, row))) {
    const key = digest([id, fingerprint])
    const tries = state.attempts[key] ?? 0
    if (tries >= 3) continue
    const work = await packet(req, id, { context })
    if (!work || work.data.focus.fingerprint !== fingerprint) continue
    if (work.data.context.some((row) => !state.done[row.id]?.includes(row.fingerprint))) continue
    state.attempts[key] = tries + 1
    state.used++
    const ticket = randomUUID()
    state.lease = {
      ticket,
      expires: Date.now() + 600_000,
      focus: id,
      ids: work.ids,
      revision: work.revision,
    }
    return { ticket, ...work.data }
  }
  return { idle: true }
}

const active = async (req: PayloadRequest) => {
  const state = await load(req)
  return state?.astra && state.voyage ? state : undefined
}

export const next = (req: PayloadRequest, time: number) =>
  serialized(req, async () => {
    const state = await active(req)
    if (!state) return
    if (time <= state.last) return unavailable()
    state.last = time
    if (state.lease && state.lease.expires <= Date.now()) delete state.lease
    const today = day()
    if (today !== state.day) {
      delete state.lease
      state.day = today
      state.used = 0
    }
    const result = state.lease || state.used >= 8 ? { idle: true } : await issue(req, state)
    await save(req, state)
    return result
  })

const currentLease = (state: State, ticket: string) => {
  const lease = state.lease
  if (!lease || lease.ticket !== ticket || lease.expires <= Date.now() || state.day !== day())
    return unavailable()
  return lease
}

const reserve = (req: PayloadRequest, ticket: string) =>
  serialized(req, async () => {
    const state = await active(req)
    if (!state) return
    const lease = currentLease(state, ticket)
    lease.ticket = randomUUID()
    await save(req, state)
    return lease
  })

export const finish = async (req: PayloadRequest, ticket: string, output: unknown) => {
  const lease = await reserve(req, ticket)
  if (!lease) return
  try {
    return await serialized(req, async () => {
      const score = await lockSeedScoring(req)
      const state = (await active(req)) ?? unavailable()
      const reserved = currentLease(state, lease.ticket)
      const fingerprint = await commit(req, reserved, output, score)
      state.done[lease.focus] = [...(state.done[lease.focus] ?? []), fingerprint]
      delete state.attempts[digest([lease.focus, fingerprint])]
      delete state.lease
      await save(req, state)
      return { ok: true }
    })
  } catch (error) {
    await serialized(req, async () => {
      const state = await load(req)
      if (state?.lease?.ticket === lease.ticket) {
        delete state.lease
        await save(req, state)
      }
    })
    throw error
  }
}
