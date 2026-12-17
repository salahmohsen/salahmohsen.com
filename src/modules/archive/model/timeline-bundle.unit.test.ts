import { describe, expect, it } from 'vitest'

import { mergeChapters, timelineBundleSchema, timelinePlan } from './timeline-bundle'

const letter = {
  importRef: 'gmail:msg:aaa111',
  kind: 'correspondence',
  title: 'رسالة تجريبية',
  bodyMarkdown: 'سطر أول\nسطر ثان\n\n<https://example.com/x>',
  language: 'mixed',
  datePrecision: 'exact',
  occurredAt: '1902-03-04',
  writtenAt: '1902-03-04T10:30:00+02:00',
  subjectPeopleNames: ['Lina Haddad', ' lina haddad '],
  correspondence: { sender: 'a', recipient: 'b', threadRef: null, direction: 'inbound' },
}
const note = {
  ...letter,
  importRef: 'gcal:diary:bbb222',
  kind: 'diary',
  writtenAt: null,
  subjectPeopleNames: [],
  correspondence: null,
}
const event = {
  importRef: 'gcal:diary:ccc333',
  title: 'حدث',
  occurredAt: '1902-03-04',
  datePrecision: 'exact',
  status: 'confirmed',
  sourceEntryImportRefs: ['gmail:msg:aaa111'],
}
const bundle = {
  version: 1,
  generatedAt: '1903-01-01T00:00:00Z',
  chapters: [{ label: 'فصل', startDate: '1901-01-01', endDate: null }],
  entries: [letter, note],
  lifeEvents: [event],
}

const parse = (change: (value: typeof bundle) => unknown = (value) => value) =>
  timelineBundleSchema.safeParse(change(structuredClone(bundle)))

describe('timelineBundleSchema', () => {
  it('accepts a valid bundle and plans it', () => {
    const parsed = parse()
    expect(parsed.success).toBe(true)
    const plan = timelinePlan(timelineBundleSchema.parse(bundle))
    expect(plan.entries[0]).toMatchObject({
      occurredAt: '1902-03-04T00:00:00.000Z',
      writtenAt: '1902-03-04T08:30:00.000Z',
      subjects: [{ relationTo: 'people', key: 'lina haddad' }],
    })
    expect(plan.entries[0]?.blocks).toEqual([
      { type: 'prose', text: 'سطر أول\nسطر ثان' },
      { type: 'prose', text: '[https://example.com/x](https://example.com/x)' },
    ])
    expect(plan.chapters).toEqual([
      { label: 'فصل', startDate: '1901-01-01T00:00:00.000Z', endDate: null },
    ])
  })

  it.each([
    ['an unknown key', (value: typeof bundle) => ({ ...value, extra: 1 })],
    [
      'a day that does not exist',
      (value: typeof bundle) => ({
        ...value,
        entries: [{ ...letter, occurredAt: '1902-02-30' }, note],
      }),
    ],
    [
      'a chapter that ends before it starts',
      (value: typeof bundle) => ({
        ...value,
        chapters: [{ label: 'x', startDate: '1902-01-01', endDate: '1901-01-01' }],
      }),
    ],
    [
      'a duplicate entry importRef',
      (value: typeof bundle) => ({ ...value, entries: [letter, letter] }),
    ],
    [
      'a duplicate life event importRef',
      (value: typeof bundle) => ({ ...value, lifeEvents: [event, event] }),
    ],
    [
      'an importRef with whitespace',
      (value: typeof bundle) => ({
        ...value,
        entries: [{ ...letter, importRef: 'gmail:msg:a b' }, note],
        lifeEvents: [],
      }),
    ],
    [
      'a dangling source entry',
      (value: typeof bundle) => ({
        ...value,
        lifeEvents: [{ ...event, sourceEntryImportRefs: ['nope'] }],
      }),
    ],
    [
      'correspondence on a diary',
      (value: typeof bundle) => ({
        ...value,
        entries: [letter, { ...note, correspondence: letter.correspondence }],
      }),
    ],
    [
      'a letter without correspondence',
      (value: typeof bundle) => ({
        ...value,
        entries: [{ ...letter, correspondence: null }, note],
      }),
    ],
    [
      'a bad direction',
      (value: typeof bundle) => ({
        ...value,
        entries: [
          { ...letter, correspondence: { ...letter.correspondence, direction: 'sideways' } },
          note,
        ],
      }),
    ],
    [
      'a proposed life event',
      (value: typeof bundle) => ({ ...value, lifeEvents: [{ ...event, status: 'proposed' }] }),
    ],
    [
      'an empty body',
      (value: typeof bundle) => ({ ...value, entries: [{ ...letter, bodyMarkdown: '  ' }, note] }),
    ],
  ])('rejects %s', (_name, change) => {
    expect(parse(change).success).toBe(false)
  })
})

describe('mergeChapters', () => {
  it('keeps row ids, appends new chapters, sorts by start and counts what changed', () => {
    const existing = [
      { id: 'row-a', label: 'Early', startDate: '1901-01-01T00:00:00.000Z', endDate: null },
      { id: 'row-b', label: 'Later', startDate: '1903-01-01T00:00:00.000Z', endDate: null },
      { id: 'row-c', label: 'Kept', startDate: '1904-01-01T00:00:00.000Z', endDate: null },
    ]
    const merged = mergeChapters(existing, [
      { label: ' early ', startDate: '1901-01-01T00:00:00.000Z', endDate: null },
      {
        label: 'Later',
        startDate: '1903-01-01T00:00:00.000Z',
        endDate: '1903-06-01T00:00:00.000Z',
      },
      { label: 'Middle', startDate: '1902-01-01T00:00:00.000Z', endDate: null },
    ])
    expect(merged.rows.map((row) => [row.id ?? null, row.label])).toEqual([
      ['row-a', 'Early'],
      [null, 'Middle'],
      ['row-b', 'Later'],
      ['row-c', 'Kept'],
    ])
    expect(merged).toMatchObject({ create: 1, update: 1, unchanged: 1 })
  })
})
