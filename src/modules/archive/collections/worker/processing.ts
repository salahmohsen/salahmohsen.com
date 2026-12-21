import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'
import { contentFingerprint } from '../../model/content-fingerprint'
import type { ProcessingStatus } from '../../model/processing'
import { inTransaction, isoUtc, txRows } from '../db'
import { digest } from '../knowledge/engine'
import {
  attemptLimit,
  automaticEntry,
  candidates,
  dailyLimit,
  day,
  excludedLease,
  expired,
  slot,
  workerState,
} from './queue'
import { excludedBody, packet } from './reading'

export const savedEntry = z.strictObject({ id: z.int().positive(), updatedAt: z.iso.datetime() })

type Snapshot = {
  fingerprint: string | null
  extracted: string | null
  marked: boolean
  automatic: boolean
  state: unknown
  bodyText: string | null
}

async function snapshot(req: PayloadRequest, { id, updatedAt }: z.infer<typeof savedEntry>) {
  const { rows } = await txRows<Snapshot>(
    req,
    sql`SELECT title, kind, language, body_text AS "bodyText", source_url AS "sourceUrl",
      (${automaticEntry}) AS automatic,
      date_precision AS "datePrecision", ${isoUtc(sql`occurred_at`)} AS "occurredAt",
      processing_content_fingerprint AS fingerprint, processing_last_extracted_fingerprint AS extracted,
      (processing_last_extracted_at IS NOT NULL AND processing_extraction_version <> '') AS marked,
      (SELECT data FROM payload_kv WHERE key=${slot}) AS state
      FROM entries WHERE id=${id} AND deleted_at IS NULL AND updated_at=${updatedAt}::timestamptz`,
  )
  return rows[0]
}

type State = z.infer<typeof workerState>
type Check = (req: PayloadRequest, input: z.infer<typeof savedEntry>) => Promise<ProcessingStatus>
const enabled = (state: State) => state.astra && state.voyage

async function reservation(req: PayloadRequest, state: State, id: number, tries: number) {
  const { lease } = state
  if (lease?.focus !== id || expired(lease, state.day)) return
  if (!tries || !state.used || !enabled(state) || !lease.ids.includes(id)) return 'unknown'
  if (excludedLease(state, lease)) return 'unknown'
  const work = await packet(req, id, lease)
  return work?.revision === lease.revision && !expired(lease, state.day) ? 'reserved' : 'unknown'
}

function availability(state: State, tries: number) {
  if (!enabled(state)) return 'paused'
  if (state.day === day() && state.used >= dailyLimit) return 'limit'
  return tries ? 'attempted' : 'eligible'
}

async function candidate(req: PayloadRequest, state: State, id: number, fingerprint: string) {
  const { entries, context } = await candidates(req, state)
  if (!entries.some((entry) => entry.id === id)) return 'excluded'
  const tries = state.attempts[digest([id, fingerprint])] ?? 0
  const reserved = await reservation(req, state, id, tries)
  if (reserved) return reserved
  if (tries >= attemptLimit) return 'held'
  if (!(await packet(req, id, { context }))) return 'excluded'
  return availability(state, tries)
}

const status: Check = async (req, input) => {
  const row = await snapshot(req, input)
  if (!row?.fingerprint || contentFingerprint(row) !== row.fingerprint) return 'unknown'
  const { fingerprint, extracted, marked } = row
  if (fingerprint === extracted) return marked ? 'complete' : 'unknown'
  if (!row.automatic || !row.bodyText || excludedBody(row.bodyText)) return 'excluded'
  const state = workerState.safeParse(row.state).data
  return state ? candidate(req, state, input.id, fingerprint) : 'unknown'
}

export const processing = (req: PayloadRequest, input: z.infer<typeof savedEntry>) =>
  inTransaction(req, async () => {
    await txRows(req, sql`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ`)
    return { status: await status(req, input) }
  })
