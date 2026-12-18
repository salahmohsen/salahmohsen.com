import { parse } from 'csv-parse/sync'
import { z } from 'zod'

import {
  editionKeys,
  InvalidEdition,
  type RecordInput,
  type Activity,
} from '../collections/providers/catalog'

const fields = z.object({
  'Book Id': z.string().regex(/^[1-9]\d*$/),
  Title: z.string().min(1),
  Author: z.string().optional(),
  ISBN: z.string().optional(),
  ISBN13: z.string().optional(),
  'My Rating': z
    .string()
    .regex(/^(?:0(?:\.0+)?|[1-4](?:\.\d+)?|5(?:\.0+)?)?$/)
    .optional(),
  'Read Count': z
    .string()
    .regex(/^\d{0,4}$/)
    .optional(),
  'Date Read': z.string().optional(),
  'Exclusive Shelf': z.string().optional(),
  Publisher: z.string().optional(),
  'Year Published': z.string().optional(),
  Binding: z.string().optional(),
})

const dateRead = (value?: string) => {
  if (!value) return
  const day = value.replaceAll('/', '-')
  z.iso.date().parse(day)
  return day + 'T00:00:00.000Z'
}

const shelfStatus = (shelf?: string) =>
  shelf === 'to-read' ? 'want' : shelf === 'currently-reading' ? 'in-progress' : undefined

const record = (input: unknown) => {
  const row = fields.parse(input)
  const id = row['Book Id']
  const identifiers = { goodreadsBookId: id, ...editionKeys([row.ISBN ?? '', row.ISBN13 ?? '']) }
  const status = shelfStatus(row['Exclusive Shelf'])
  const occurredAt = dateRead(row['Date Read'])
  const count = Math.max(Number(row['Read Count'] ?? 0), occurredAt ? 1 : 0)
  const events: Activity[] = Array.from({ length: count }, (_, index) => ({
    activity: 'read',
    externalEventKey: 'read:' + id + ':' + (index + 1),
    occurredAt: index === count - 1 ? occurredAt : undefined,
  }))
  const rating = Number(row['My Rating'])
  if (rating)
    events.push({
      activity: 'rated',
      externalEventKey: 'rating:' + id,
      rating,
      ratingScope: 'work',
    })
  const year = row['Year Published']
  return {
    events,
    work: {
      title: row.Title,
      type: 'book',
      creator: row.Author,
      identifiers,
      provider: 'goodreads',
      status,
      url: 'https://www.goodreads.com/book/show/' + id,
      edition: {
        publisher: row.Publisher,
        label: row.Binding,
        year: year && /^\d{4}$/.test(year) ? Number(year) : undefined,
      },
    },
  } satisfies RecordInput
}

/** Discard non-catalog columns before validation and quarantine every copy of a repeated book ID. */
export const goodreadsPlan = (csv: string) => {
  const rows: unknown[] = parse(csv, {
    bom: true,
    skip_empty_lines: true,
    trim: true,
    columns: (header: string[]) => {
      if (
        !header.includes('Book Id') ||
        !header.includes('Title') ||
        new Set(header).size !== header.length
      )
        throw new Error('Invalid header')
      return header.map((key) => (Object.hasOwn(fields.shape, key) ? key : false))
    },
  })
  if (!rows.length) throw new Error('Empty export')
  const unique = new Map<string, RecordInput>()
  const seen = new Set<string>()
  for (const input of rows) {
    const id = z.object({ 'Book Id': z.string() }).parse(input)['Book Id']
    if (seen.has(id)) {
      unique.delete(id)
      continue
    }
    seen.add(id)
    try {
      unique.set(id, record(input))
    } catch (error) {
      if (!(error instanceof InvalidEdition || error instanceof z.ZodError)) throw error
    }
  }
  return { records: [...unique.values()], invalid: rows.length - unique.size }
}
