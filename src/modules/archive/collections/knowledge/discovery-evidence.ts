import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'
import { txRows } from '../db'
import { permit } from '../access/permits'
import { interpretation, reference, type Discovery } from '../../model/discovery'
import { exactPassage, quoted } from '../../model/extraction-plan'
import { digest } from './engine'
import { manifest, unavailable, type Original } from '../access/originals'

export const offer = interpretation.extend({
  evidence: z
    .array(reference.extend({ excerpt: z.string().min(1).max(2000) }))
    .min(2)
    .max(12),
})

export const proposal = interpretation.extend({
  references: z.array(reference).min(2).max(12),
  dependencies: manifest,
})
export type Proposal = z.infer<typeof proposal>

type Ground = Discovery['evidence'][number]

const resolve = (ref: z.infer<typeof reference>, original: Original) => {
  const { title, writtenAt, occurredAt, datePrecision, body } = original
  const points = Array.from(body)
  const { start, end } = ref
  const excerpt = points.slice(start, end).join('')
  if (end > points.length || !exactPassage(body, excerpt) || quoted(body, excerpt))
    return unavailable()
  const contextStart = Math.max(0, start - 180)
  return {
    ...ref,
    title,
    excerpt,
    speaker: 'self',
    writtenAt,
    occurredAt,
    datePrecision,
    date: occurredAt ?? writtenAt,
    contextStart,
    context: points.slice(contextStart, end + 180).join(''),
  } satisfies Ground
}

export const evidence = (item: Proposal, rows: Map<number, Original>) =>
  item.references.map((ref) => resolve(ref, rows.get(ref.entryId) ?? unavailable()))

const ordered = (grounds: Ground[]) =>
  grounds.every((ground, i) => {
    const previous = grounds[i - 1]?.occurredAt
    return (
      ground.stance !== 'hunch' &&
      ground.datePrecision === 'exact' &&
      ground.occurredAt &&
      (!previous || previous.slice(0, 10) < ground.occurredAt.slice(0, 10))
    )
  })

const verify = (
  grounds: Ground[],
  rows: Map<number, Original>,
  chronology: Proposal['chronology'],
) => {
  const support = grounds.filter((g) => g.role === 'support')
  const origins = support.map((g) => rows.get(g.entryId)?.sourceUrl ?? g.entryId)
  if (
    support.length < 2 ||
    new Set(origins).size !== support.length ||
    !support.some((g) => g.stance === 'assert')
  )
    return unavailable()
  if (new Set(grounds.map((g) => g.excerpt.normalize('NFC').trim())).size !== grounds.length)
    return unavailable()
  if (chronology === 'change' && !ordered(support)) return unavailable()
  return digest(support.map((g) => g.entryId).toSorted((a, b) => a - b))
}

export const prepareProposal = (
  input: z.infer<typeof offer>,
  grant: {
    dependencies: z.infer<typeof manifest>
    windows: { entryId: number; start: number; end: number }[]
  },
  rows: Map<number, Original>,
) => {
  const { evidence: spans, ...reading } = input
  const grounds = spans.map(({ excerpt, ...ref }) => {
    const opened = grant.windows.some(
      (w) => w.entryId === ref.entryId && w.start <= ref.start && w.end >= ref.end,
    )
    const original = rows.get(ref.entryId) ?? unavailable()
    const ground = resolve(ref, original)
    if (!opened || ground.excerpt !== excerpt) return unavailable()
    return ground
  })
  const references = spans.map(({ excerpt: _excerpt, ...ref }) => ref)
  const data = { ...reading, references, dependencies: grant.dependencies }
  return { data, identity: verify(grounds, rows, data.chronology) }
}

export const suggest = async (
  req: PayloadRequest,
  { data, identity }: ReturnType<typeof prepareProposal>,
) => {
  const existing = await txRows(req, sql`SELECT id FROM discoveries WHERE identity=${identity}`)
  if (!existing.rows.length) {
    const revision = await permit()
    await txRows(
      req,
      sql`INSERT INTO discoveries (revision,identity,status,proposal)
                VALUES (${revision},${identity},'suggested',${JSON.stringify(data)}::jsonb)`,
    )
  }
}
