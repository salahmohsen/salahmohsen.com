import { z } from 'zod'
import { literalMatches, unavailable, type Original } from './originals'

export const searchInput = z.strictObject({ term: z.string().trim().min(1).max(200) })
export const readInput = z.strictObject({
  entryId: z.int().positive(),
  offset: z.int().nonnegative().default(0),
})

export const searchOriginals = (
  rows: ReadonlyMap<number, Original>,
  term: string,
  ids: Iterable<number> = rows.keys(),
) => ({
  matches: Array.from(ids).flatMap((id) => {
    const { body } = rows.get(id) ?? unavailable()
    const result = literalMatches(body, term)
    return result.count ? [{ entryId: id, ...result }] : []
  }),
})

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
