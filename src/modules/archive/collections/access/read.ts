import { z } from 'zod'
import { literalMatches, unavailable, type Original } from './originals'

export const searchInput = z.strictObject({ term: z.string().trim().min(1).max(200) })
export const pageInput = searchInput.extend({ offset: z.int().nonnegative().default(0) })
export const readInput = z.strictObject({
  entryId: z.int().positive(),
  offset: z.int().nonnegative().default(0),
})

type Texts = ReadonlyMap<number, Pick<Original, 'body'>>

function* hits(rows: Texts, term: string, ids: Iterable<number>) {
  for (const id of ids) {
    const { body } = rows.get(id) ?? unavailable()
    const result = literalMatches(body, term)
    if (result.count) yield { entryId: id, ...result }
  }
}

export const searchOriginals = (rows: Texts, term: string, ids: Iterable<number>) => ({
  matches: Array.from(hits(rows, term, ids)),
})

export function searchPage(rows: Texts, { term, offset }: z.output<typeof pageInput>) {
  const matches = []
  let index = 0
  for (const match of hits(rows, term, rows.keys())) {
    if (index++ < offset) continue
    if (matches.length === 50) return { matches, nextOffset: offset + matches.length }
    matches.push(match)
  }
  return { matches, nextOffset: null }
}

export const rereadOriginal = (
  rows: ReadonlyMap<number, Original>,
  { entryId, offset }: z.output<typeof readInput>,
) => {
  const original = rows.get(entryId) ?? unavailable()
  const { body, kind, language, occurredAt, writtenAt, datePrecision, fingerprint } = original
  const points = Array.from(body)
  if (offset > points.length) return unavailable()
  const end = Math.min(offset + 4000, points.length)

  return {
    entryId,
    kind,
    language,
    occurredAt,
    writtenAt,
    datePrecision,
    expectedContentFingerprint: fingerprint,
    offset,
    passage: points.slice(offset, end).join(''),
    nextOffset: end < points.length ? end : null,
  }
}
