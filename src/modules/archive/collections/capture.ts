import { sql } from '@payloadcms/db-postgres'
import type { Endpoint, PayloadRequest } from 'payload'
import type { Entry, Source } from '@/payload-types'
import { capturePath, captureRequest, type Capture, type Receipt } from '../model/capture'
import { cairoDay } from '../model/correspondence'
import { plainTextToLexical } from '../model/entry-text'
import { shareSenderNames } from './entry-links'
import { inTransaction, txRows } from './db'
import { ownerRequest, reply } from './owner-request'

const target = async (req: PayloadRequest, input: Capture, now: Date) => {
  if (input.action === 'write') return {}
  if (input.action === 'reflect') {
    const { rows } = await txRows<{ source: number }>(
      req,
      sql`SELECT source_id AS source FROM encounters WHERE id=${input.encounter} FOR SHARE`,
    )
    if (!rows[0]) throw new Error('Missing encounter')
    return { source: rows[0].source, encounter: input.encounter }
  }
  const { rows } = await txRows<Pick<Source, 'type'>>(
    req,
    sql`SELECT type FROM sources WHERE id=${input.source} FOR SHARE`,
  )
  const work = rows[0]
  if (!work) throw new Error('Missing work')
  if (input.action === 'about') return { source: input.source }
  if (work.type === 'film' || work.type === 'series') throw new Error('Use Trakt')
  const encounterDate = input.date ?? cairoDay(now)!
  const encounter = await req.payload.create({
    collection: 'encounters',
    req,
    overrideAccess: false,
    depth: 0,
    data: {
      source: input.source,
      activity: work.type === 'podcast' ? 'listened' : 'read',
      occurredAt: encounterDate,
      datePrecision: 'exact',
      origin: 'manual',
    },
  })
  return { source: input.source, encounter: encounter.id, encounterDate }
}

function writingDates(
  writing: NonNullable<Capture['writing']>,
  occurredAt: string | null,
  now: Date,
) {
  const writtenAt = writing.writtenAt === 'now' ? now.toISOString() : (writing.writtenAt ?? null)
  const fallback = writing.language.startsWith('ar') ? 'بدون عنوان' : 'Untitled'
  return {
    title: writing.title || (occurredAt ?? cairoDay(writtenAt) ?? fallback),
    writtenAt,
    occurredAt,
    datePrecision: occurredAt ? 'exact' : 'undated',
  } satisfies Partial<Entry>
}

const save = (req: PayloadRequest, input: Capture) =>
  inTransaction<Receipt>(req, async () => {
    const now = new Date()
    if (input.writing) await shareSenderNames(req)
    const { source, encounter, encounterDate } = await target(req, input, now)
    const { date, writing } = input
    if (!writing) return { encounter }
    const entry = await req.payload.create({
      collection: 'entries',
      req,
      overrideAccess: false,
      depth: 0,
      data: {
        ...writingDates(writing, date ?? encounterDate ?? null, now),
        body: plainTextToLexical(writing.body) as Entry['body'],
        language: writing.language,
        kind: input.action === 'write' ? input.kind : 'reflection',
        encounters: encounter ? [encounter] : [],
        subjects: source ? [{ relationTo: 'sources', value: source }] : [],
      },
    })
    return { entry: entry.id, encounter }
  })

export const captureEndpoint: Endpoint = {
  path: capturePath,
  method: 'post',
  handler: ownerRequest('capture', captureRequest, save, () =>
    reply({ error: 'Capture failed' }, 422),
  ),
}
