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
  subjectPeopleNames: ['Mina Halim', ' mina halim '],
  correspondence: {
    sender: 'Mina H',
    recipient: 'Owner Name',
    threadRef: 'gmail:thread:f1',
    direction: 'inbound',
  },
}
const reply = {
  ...letter,
  importRef: 'gmail:msg:aaa222',
  title: 'عنوان آخر',
  language: 'en',
  occurredAt: '1902-03-05',
  writtenAt: '1902-03-05T09:00:00+02:00',
  subjectPeopleNames: [],
  correspondence: {
    sender: 'Owner Name',
    recipient: 'Mina H',
    threadRef: 'gmail:thread:f1',
    direction: 'outbound',
  },
}
const earlier = {
  ...letter,
  importRef: 'gmail:msg:aaa000',
  title: 'أول عنوان',
  language: 'en',
  occurredAt: '1902-03-03',
  writtenAt: '1902-03-03T09:00:00+02:00',
}
const outboundOnly = {
  ...reply,
  importRef: 'gmail:msg:bbb111',
  language: 'en',
  subjectPeopleNames: [],
  correspondence: {
    sender: 'Owner Name',
    recipient: 'Nadia Karim',
    threadRef: 'gmail:thread:f2',
    direction: 'outbound',
  },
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
  sourceEntryImportRefs: ['gmail:msg:aaa111', 'gmail:msg:aaa222', 'gcal:diary:bbb222'],
}
const bundle = {
  version: 1,
  generatedAt: '1903-01-01T00:00:00Z',
  chapters: [{ label: 'فصل', startDate: '1901-01-01', endDate: null }],
  entries: [letter, reply, earlier, outboundOnly, note],
  lifeEvents: [event],
}

const parse = (change: (value: typeof bundle) => unknown = (value) => value) =>
  timelineBundleSchema.safeParse(change(structuredClone(bundle)))

const correspondenceOf = (change: Partial<typeof letter.correspondence>, base = letter) => ({
  ...base,
  correspondence: { ...base.correspondence, ...change },
})

describe('timelinePlan', () => {
  const plan = timelinePlan(timelineBundleSchema.parse(bundle))
  const thread = plan.entries.find((entry) => entry.importRef === 'gmail:thread:f1')
  const only = plan.entries.find((entry) => entry.importRef === 'gmail:thread:f2')

  it('groups messages by thread and keeps diary entries one to one', () => {
    expect(plan.entries.map((entry) => entry.importRef)).toEqual([
      'gcal:diary:bbb222',
      'gmail:thread:f1',
      'gmail:thread:f2',
    ])
    expect(plan.entries[0]).toMatchObject({
      kind: 'diary',
      links: [],
      occurredAt: '1902-03-04T00:00:00.000Z',
    })
    expect(plan.entries[0]).toHaveProperty('blocks')
  })

  it('orders messages by writtenAt and takes the earliest title, language and day', () => {
    expect(thread).toMatchObject({
      kind: 'correspondence',
      title: 'أول عنوان',
      language: 'mixed',
      occurredAt: '1902-03-03T00:00:00.000Z',
      datePrecision: 'exact',
      writtenAt: '1902-03-05T07:00:00.000Z',
      needsReview: false,
    })
    expect(
      thread?.kind === 'correspondence' && thread.correspondence.messages.map((m) => m.externalId),
    ).toEqual(['gmail:msg:aaa000', 'gmail:msg:aaa111', 'gmail:msg:aaa222'])
  })

  it('keeps one language when every message agrees', () => {
    expect(only).toMatchObject({ language: 'en', title: 'عنوان آخر' })
  })

  it('names the sender key on inbound messages and none on outbound ones', () => {
    const messages = thread?.kind === 'correspondence' ? thread.correspondence.messages : []
    expect(messages.map((m) => [m.direction, m.fromKey])).toEqual([
      ['inbound', 'mina h'],
      ['inbound', 'mina h'],
      ['outbound', null],
    ])
    expect(messages[1]).toMatchObject({
      sentAt: '1902-03-04T08:30:00.000Z',
      body: expect.stringContaining('سطر أول'),
    })
  })

  it('subjects are the bundle names, inbound senders and outbound recipients', () => {
    expect(thread?.subjects).toEqual([
      { relationTo: 'people', key: 'mina halim' },
      { relationTo: 'people', key: 'mina h' },
    ])
    expect(only?.subjects).toEqual([{ relationTo: 'people', key: 'nadia karim' }])
  })

  it('remaps life event sources to thread refs without duplicates and retires the messages', () => {
    expect(plan.lifeEvents[0]?.sourceEntryImportRefs).toEqual([
      'gmail:thread:f1',
      'gcal:diary:bbb222',
    ])
    expect(plan.retiredEntryRefs).toEqual([
      'gmail:msg:aaa111',
      'gmail:msg:aaa222',
      'gmail:msg:aaa000',
      'gmail:msg:bbb111',
    ])
    expect(plan.chapters).toEqual([
      { label: 'فصل', startDate: '1901-01-01T00:00:00.000Z', endDate: null },
    ])
  })
})

describe('timelineBundleSchema', () => {
  it.each([
    '',
    ' ',
    'gmail:thread:',
    'gmail:msg:abc',
    'gmail:thread:a b',
    'gmail:thread:abc ',
    'gmail:thread:../a',
    'gmail:thread:' + 'a'.repeat(500),
  ])('rejects malformed thread reference %s', (threadRef) => {
    expect(
      parse((value) => ({ ...value, entries: [correspondenceOf({ threadRef })], lifeEvents: [] }))
        .success,
    ).toBe(false)
  })

  it.each([{ direction: 'sideways' }, { direction: 'dialogue' }, { threadRef: null }])(
    'rejects %o on a letter',
    (change) => {
      const invalid = { ...letter, correspondence: { ...letter.correspondence, ...change } }
      expect(parse((value) => ({ ...value, entries: [invalid, reply, note] })).success).toBe(false)
    },
  )

  it('accepts a valid bundle', () => {
    expect(parse().success).toBe(true)
  })

  it.each([
    ['an unknown key', (value: typeof bundle) => ({ ...value, extra: 1 })],
    [
      'a day that does not exist',
      (value: typeof bundle) => ({
        ...value,
        entries: [{ ...letter, occurredAt: '1902-02-30' }, reply, note],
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
      (value: typeof bundle) => ({ ...value, entries: [letter, letter, reply, note] }),
    ],
    [
      'a duplicate life event importRef',
      (value: typeof bundle) => ({ ...value, lifeEvents: [event, event] }),
    ],
    [
      'an importRef with whitespace',
      (value: typeof bundle) => ({
        ...value,
        entries: [{ ...letter, importRef: 'gmail:msg:a b' }, reply, note],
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
        entries: [letter, reply, { ...note, correspondence: letter.correspondence }],
      }),
    ],
    [
      'a letter without correspondence',
      (value: typeof bundle) => ({
        ...value,
        entries: [{ ...letter, correspondence: null }, reply, note],
      }),
    ],
    [
      'a null writtenAt on a letter',
      (value: typeof bundle) => ({
        ...value,
        entries: [{ ...letter, writtenAt: null }, reply, note],
      }),
    ],
    [
      'a blank inbound sender',
      (value: typeof bundle) => ({
        ...value,
        entries: [correspondenceOf({ sender: '  ' }), reply, note],
      }),
    ],
    [
      'a thread ref that is an entry importRef',
      (value: typeof bundle) => ({
        ...value,
        entries: [letter, reply, { ...note, importRef: letter.correspondence.threadRef }],
        lifeEvents: [],
      }),
    ],
    [
      'a proposed life event',
      (value: typeof bundle) => ({ ...value, lifeEvents: [{ ...event, status: 'proposed' }] }),
    ],
    [
      'an empty body',
      (value: typeof bundle) => ({
        ...value,
        entries: [{ ...letter, bodyMarkdown: '  ' }, reply, note],
      }),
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
