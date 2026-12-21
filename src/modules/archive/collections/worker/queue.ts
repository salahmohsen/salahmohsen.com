import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'
import { ENV } from 'varlock/env'
import { z } from 'zod'
import { txRows } from '../db'
import { serialized, unavailable } from '../access/originals'
import { digest } from '../knowledge/engine'
import { lockSeedScoring } from '../knowledge/scoring'
import { voyageEmbedder } from '../providers/voyage'
import { packet, prepare, commit } from './reading'

export const slot = 'archive:worker'
export const dailyLimit = 8
export const attemptLimit = 3
const permissions = {
  astra: z.boolean(),
  voyage: z.boolean(),
  exclude: z.array(z.int().positive()).max(500).optional(),
}
export const controlInput = z.union([
  z.strictObject({ action: z.enum(['activate', 'resume']), ...permissions }),
  z.strictObject({ action: z.enum(['status', 'pause']) }),
])
const leaseSchema = z.object({
  ticket: z.uuid(),
  expires: z.int(),
  focus: z.int().positive(),
  ids: z.array(z.int().positive()).min(1),
  revision: z.string().min(1),
})
export const workerState = z.object({
  ...permissions,
  exclude: permissions.exclude.unwrap(),
  done: z.record(z.string(), z.array(z.string())),
  attempts: z.record(z.string(), z.int().positive().max(attemptLimit)),
  day: z.iso.date(),
  used: z.int().min(0).max(dailyLimit),
  last: z.int(),
  lease: leaseSchema.optional(),
})
type Lease = z.infer<typeof leaseSchema>
type State = z.infer<typeof workerState>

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

export const automaticEntry = sql`deleted_at IS NULL AND kind IN ('diary','reflection','note','poem') AND btrim(body_text)<>''`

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
 (${automaticEntry}
 AND processing_last_extracted_fingerprint IS DISTINCT FROM processing_content_fingerprint) AS eligible
 FROM entries WHERE processing_content_fingerprint IS NOT NULL ORDER BY updated_at,id`,
  )
  return rows
}

export const day = () => new Date().toISOString().slice(0, 10)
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
  held: Object.values(state.attempts).filter((n) => n >= attemptLimit).length,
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

export const candidates = async (req: PayloadRequest, state: State) => {
  const excluded = new Set(state.exclude)
  const entries = (await fingerprints(req)).filter((r) => !excluded.has(r.id))
  const context = entries.filter((r) => state.done[r.id]?.includes(r.fingerprint)).map((r) => r.id)
  return { context, entries: entries.filter((row) => pending(state, row)) }
}

const issue = async (req: PayloadRequest, state: State) => {
  const { context, entries } = await candidates(req, state)
  for (const { id, fingerprint } of entries) {
    const key = digest([id, fingerprint])
    const tries = state.attempts[key] ?? 0
    if (tries >= attemptLimit) continue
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
    const result =
      state.lease || state.used >= dailyLimit ? { idle: true } : await issue(req, state)
    await save(req, state)
    return result
  })

export const expired = (lease: Lease, reservedDay: string) =>
  lease.expires <= Date.now() || reservedDay !== day()

const checkTime = (lease: Lease, reservedDay: string) => {
  if (expired(lease, reservedDay)) return unavailable()
}

export const excludedLease = (state: State, lease: Lease) => {
  const excluded = new Set(state.exclude)
  return lease.ids.some((id) => excluded.has(id))
}

const currentLease = (state: State, ticket: string) => {
  const lease = state.lease
  if (!lease || lease.ticket !== ticket) return unavailable()
  if (excludedLease(state, lease)) return unavailable()
  checkTime(lease, state.day)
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

type Embeddings = { texts: string[]; vectors: number[][] }

// WARNING: Start fetch under the consent lock. Only await its result after commit.
const dispatch = (texts: string[]) => {
  const response = voyageEmbedder({ apiKey: ENV.VOYAGE_API_KEY }, 1)(texts, 'document')
  return { texts, vectors: response.catch(() => null) }
}

const chargedAttempt = (state: State, focus: number, fingerprint: string) => {
  const key = digest([focus, fingerprint])
  const tries = state.attempts[key] ?? 0
  if (tries < 1 || tries > attemptLimit || state.used < 1 || state.used > dailyLimit)
    return unavailable()
  return key
}

const finishLocked = (req: PayloadRequest, lease: Lease, output: unknown, batch?: Embeddings) =>
  serialized(req, async () => {
    const score = await lockSeedScoring(req)
    const state = (await active(req)) ?? unavailable()
    const reserved = currentLease(state, lease.ticket)
    if (!isDeepStrictEqual(reserved, lease)) return unavailable()
    const reading = await prepare(req, reserved, output)
    const key = chargedAttempt(state, lease.focus, reading.focus.fingerprint)
    checkTime(reserved, state.day)
    if (!batch && reading.texts.length) return dispatch(reading.texts)
    const { texts, vectors } = batch ?? { texts: [], vectors: [] }
    if (!isDeepStrictEqual(texts, reading.texts)) return unavailable()
    const fingerprint = await commit(req, reading, vectors, score)
    checkTime(reserved, state.day)
    state.done[lease.focus] = [...(state.done[lease.focus] ?? []), fingerprint]
    delete state.attempts[key]
    delete state.lease
    await save(req, state)
  })

export const finish = async (req: PayloadRequest, ticket: string, output: unknown) => {
  const lease = await reserve(req, ticket)
  if (!lease) return
  try {
    const request = await finishLocked(req, lease, output)
    if (request) {
      const vectors = (await request.vectors) ?? unavailable()
      await finishLocked(req, lease, output, { texts: request.texts, vectors })
    }
    return { ok: true }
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
