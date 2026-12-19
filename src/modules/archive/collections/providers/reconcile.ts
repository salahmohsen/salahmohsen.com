import { sql } from '@payloadcms/db-postgres'
import { createHash } from 'node:crypto'
import type { PayloadRequest } from 'payload'

import type { Encounter, Source } from '@/payload-types'
import { inSequence } from '@/shared/lib/in-sequence'

import type { ProviderReport } from '../../model/provider-request'
import { txRows } from '../mcp/db'
import type { Activity, RecordInput, Work } from './catalog'
import { sourceChange, sourceIndex } from './match'

type Origin = 'trakt' | 'goodreads'
type Report = Omit<ProviderReport, 'sourceIds'> & { sourceIds: Set<number> }

const counts = () => ({ created: 0, updated: 0, unchanged: 0 })
const signature = (
  event: Pick<Encounter, 'source' | 'datePrecision'> & Omit<Activity, 'externalEventKey'>,
) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        event.source,
        event.activity,
        event.datePrecision,
        event.occurredAt,
        event.ratingScope,
        event.rating,
        event.seasonNumber,
        event.episodeNumber,
        event.episodeTitle,
      ]),
    )
    .digest('hex')

const options = (req: PayloadRequest) =>
  ({ req, overrideAccess: !req.user, depth: 0, joins: false }) as const

const localKey = (
  event: Pick<Encounter, 'source' | 'activity' | 'seasonNumber' | 'episodeNumber' | 'occurredAt'>,
) =>
  JSON.stringify([
    event.source,
    event.activity,
    event.seasonNumber,
    event.episodeNumber,
    event.occurredAt?.slice(0, 10),
  ])

type Ledger = Record<string, { id: number; hash: string }>

const unchanged = (
  prior: Ledger[string] | undefined,
  previous: Encounter,
  source: number,
  before: string,
) => prior?.id === previous.id && prior.hash === before && previous.source === source

export const writeState = async (req: PayloadRequest, key: string, value: object) => {
  await txRows(
    req,
    sql`INSERT INTO payload_kv (key,data) VALUES (${key},${JSON.stringify(value)}::jsonb)
    ON CONFLICT (key) DO UPDATE SET data=EXCLUDED.data`,
  )
}

const updateConflict = (
  prior: Ledger[string] | undefined,
  previous: Encounter,
  before: string,
  event: Activity & { source: number },
) => {
  if (!unchanged(prior, previous, event.source, before)) return 'local-change'
  if (previous.occurredAt && !event.occurredAt) return 'missing-date'
}

const encounterWriter = async (
  req: PayloadRequest,
  origin: Origin,
  apply: boolean,
  report: Report,
) => {
  const slot = 'archive:events:' + origin
  const { rows } = await txRows<{ data: Ledger }>(
    req,
    sql`SELECT data FROM payload_kv WHERE key=${slot}`,
  )
  const ledger = rows[0]?.data ?? {}
  const { docs } = await req.payload.find({
    collection: 'encounters',
    pagination: false,
    ...options(req),
  })
  const saved = new Map<string, Encounter>()
  const locals = new Map<string, number>()
  for (const event of docs) {
    if (event.origin === origin && event.externalEventKey) saved.set(event.externalEventKey, event)
    else locals.set(localKey(event), event.id)
  }
  const unseen = new Set(saved.keys())
  const write = async (event: Activity, source: number, identifiers: Work['identifiers']) => {
    const key = event.externalEventKey
    const previous = saved.get(key)
    const data = {
      ...event,
      source,
      origin,
      datePrecision: event.occurredAt ? ('exact' as const) : ('unknown' as const),
    }
    const hash = signature(data)
    const prior = ledger[key]
    const hold = (reason: string, id: number) => {
      report.review.push({ reason, candidates: [id], identifiers, key })
    }
    if (previous) {
      const before = signature(previous)
      if (before === hash) {
        report.encounters.unchanged++
        return
      }
      const reason = updateConflict(prior, previous, before, data)
      if (reason) return hold(reason, previous.id)
      report.encounters.updated++
      if (apply) {
        await req.payload.update({
          collection: 'encounters',
          id: previous.id,
          data,
          ...options(req),
        })
        ledger[key] = { id: previous.id, hash }
      }
      return
    }
    if (prior) return hold('removed-or-rekeyed', prior.id)
    const local = locals.get(localKey(data))
    if (local) return hold('possible-duplicate', local)
    report.encounters.created++
    if (apply) {
      const created = await req.payload.create({ collection: 'encounters', data, ...options(req) })
      ledger[key] = { id: created.id, hash }
    }
  }
  const finish = async (full: boolean) => {
    if (full) for (const key of unseen) report.missing.push(saved.get(key)!.id)
    if (apply && (report.encounters.created || report.encounters.updated))
      await writeState(req, slot, ledger)
  }
  const seen = (events: Activity[]) => {
    for (const event of events) unseen.delete(event.externalEventKey)
  }
  return { write, finish, seen }
}

type Batch = {
  records: RecordInput[]
  apply: boolean
  selection?: number | 'new'
  origin?: Origin
  full?: boolean
}

/** Run inside one archive transaction. Simulate new IDs for preview without advancing sequences. */
export const reconcile = async (
  req: PayloadRequest,
  { records, apply, selection, origin, full = false }: Batch,
) => {
  if (apply) await txRows(req, sql`LOCK TABLE sources, encounters IN SHARE ROW EXCLUSIVE MODE`)
  const report: Report = {
    sources: counts(),
    encounters: counts(),
    review: [],
    missing: [],
    sourceIds: new Set(),
  }
  const { docs } = await req.payload.find({
    collection: 'sources',
    pagination: false,
    ...options(req),
  })
  const index = sourceIndex(docs)
  const writer = origin ? await encounterWriter(req, origin, apply, report) : undefined
  const save = async (work: Work, source?: Source) => {
    const change = sourceChange(work, source)
    if (!change) {
      if (!report.sourceIds.has(source!.id)) report.sources.unchanged++
      return source!
    }
    if (source) report.sources.updated++
    else report.sources.created++
    if (!apply)
      return {
        id: -report.sources.created,
        title: work.title,
        type: work.type,
        ...source,
        ...change,
      } as Source
    if (source)
      return req.payload.update({
        collection: 'sources',
        id: source.id,
        data: change,
        ...options(req),
      })
    return req.payload.create({
      collection: 'sources',
      data: { title: work.title, type: work.type, ...change },
      ...options(req),
    })
  }
  await inSequence(records, async ({ work, events }) => {
    writer?.seen(events)
    const result = index.match(work, selection)
    if (result.held) {
      report.review.push({
        reason: result.held,
        candidates: [...result.candidates],
        identifiers: work.identifiers,
      })
      return
    }
    const source = await save(work, result.source)
    index.add(source)
    report.sourceIds.add(source.id)
    if (writer)
      await inSequence(events, (event) => writer.write(event, source.id, work.identifiers))
  })
  await writer?.finish(full)
  return { ...report, sourceIds: [...report.sourceIds].filter((id) => id > 0) }
}
