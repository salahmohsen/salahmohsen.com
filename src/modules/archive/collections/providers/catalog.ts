import type { Encounter, Source } from '@/payload-types'

export type Work = Pick<
  Source,
  'type' | 'title' | 'creator' | 'edition' | 'originalTitle' | 'originalLanguage' | 'status'
> & {
  identifiers: NonNullable<Source['identifiers']>
  provider: 'trakt' | 'tmdb' | 'goodreads' | 'google-books'
  url: string
}

export type Activity = Pick<
  Encounter,
  | 'activity'
  | 'rating'
  | 'ratingScope'
  | 'episodeNumber'
  | 'seasonNumber'
  | 'episodeTitle'
  | 'occurredAt'
> & { externalEventKey: string }

export type RecordInput = { work: Work; events: Activity[] }

const checkDigit = (digits: string, modulus: number) => {
  const sum = [...digits].reduce(
    (total, digit, i) => total + Number(digit) * (modulus === 11 ? 10 - i : 1 + 2 * (i % 2)),
    0,
  )
  const digit = (modulus - (sum % modulus)) % modulus
  return digit === 10 ? 'X' : String(digit)
}

export class InvalidEdition extends Error {}

/** Return both equivalent edition keys where the ISBN prefix permits conversion. */
export const editionKeys = (values: string[]) => {
  const keys = new Map<string, string>()
  for (const raw of values) {
    const code = raw
      .replace(/^="(.*)"$/, '$1')
      .replaceAll(/[-\s]/g, '')
      .toUpperCase()
    if (!code) continue
    const short = /^\d{9}[\dX]$/.test(code)
    if (
      (!short && !/^97[89]\d{10}$/.test(code)) ||
      checkDigit(code.slice(0, -1), short ? 11 : 10) !== code.at(-1)
    )
      throw new InvalidEdition('Invalid ISBN')
    const stem = short ? '978' + code.slice(0, -1) : code.slice(0, -1)
    keys.set(stem, stem + checkDigit(stem, 10))
  }
  if (keys.size > 1) throw new InvalidEdition('Conflicting editions')
  const isbn13 = [...keys.values()][0]
  if (!isbn13) return {}
  if (!isbn13.startsWith('978')) return { isbn13 }
  const short = isbn13.slice(3, -1)
  return { isbn13, isbn10: short + checkDigit(short, 11) }
}
