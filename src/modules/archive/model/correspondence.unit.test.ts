import { describe, expect, it } from 'vitest'

import {
  cairoDay,
  compileCorrespondenceText,
  inboundSenderIds,
  OWNER_LABEL,
  senderSubjects,
  storedSender,
} from './correspondence'

const names = new Map([
  ['7', '  Mina Halim '],
  ['8', 'Nadia Karim'],
])

describe('cairoDay', () => {
  it.each([
    ['2024-01-01T22:30:00Z', '2024-01-02'],
    ['2024-07-01T21:30:00Z', '2024-07-02'],
    ['2024-07-01T20:59:59Z', '2024-07-01'],
  ])('%s is %s on the Cairo wall clock', (instant, day) => {
    expect(cairoDay(instant)).toBe(day)
  })

  it('returns undefined for a non-date', () => {
    expect(cairoDay('nope')).toBeUndefined()
    expect(cairoDay(5)).toBeUndefined()
  })
})

describe('compileCorrespondenceText', () => {
  it('writes one header per message with the owner, a known person or unknown', () => {
    const text = compileCorrespondenceText(
      [
        { direction: 'outbound', from: 7, sentAt: '2024-07-01T10:00:00Z', body: 'a' },
        { direction: 'inbound', from: 7, sentAt: '2024-07-01T11:00:00Z', body: 'b' },
        { direction: 'inbound', from: { id: 8 }, sentAt: '2024-07-02T11:00:00Z', body: 'c' },
        { direction: 'inbound', from: 99, sentAt: '2024-07-03T11:00:00Z', body: 'd' },
        { direction: 'inbound', from: null, sentAt: '2024-07-04T11:00:00Z', body: 'e' },
      ],
      undefined,
      names,
    )
    expect(text).toBe(
      [
        `[2024-07-01 | outbound | ${OWNER_LABEL}]\na`,
        '[2024-07-01 | inbound | Mina Halim]\nb',
        '[2024-07-02 | inbound | Nadia Karim]\nc',
        '[2024-07-03 | inbound | unknown]\nd',
        '[2024-07-04 | inbound | unknown]\ne',
      ].join('\n\n'),
    )
  })

  it('falls back to the occurred day, then undated, and names a missing direction unknown', () => {
    expect(compileCorrespondenceText([{ body: 'x' }], '2024-05-06T00:00:00.000Z', names)).toBe(
      '[2024-05-06 | unknown | unknown]\nx',
    )
    expect(compileCorrespondenceText([{ direction: 'outbound', body: 'x' }], null, names)).toBe(
      '[undated | outbound | Owner]\nx',
    )
  })

  it('keeps Arabic text verbatim, normalizes line endings and trims', () => {
    expect(
      compileCorrespondenceText(
        [{ direction: 'outbound', body: '  مرحبا\r\nيا صديقي  \n' }],
        null,
        names,
      ),
    ).toBe('[undated | outbound | Owner]\nمرحبا\nيا صديقي')
  })

  it('is total and idempotent over malformed input', () => {
    for (const input of [undefined, 'x', 3, [null], [{}], [[]]]) {
      expect(typeof compileCorrespondenceText(input, undefined, names)).toBe('string')
    }
    const once = compileCorrespondenceText([{ direction: 'outbound', body: ' a ' }], null, names)
    expect(
      compileCorrespondenceText([{ direction: 'outbound', body: once }], null, names),
    ).toContain(once)
  })
})

describe('sender helpers', () => {
  const rows = [
    { direction: 'outbound', from: 7 },
    { direction: 'inbound', from: 7 },
    { direction: 'inbound', from: { id: 7 } },
    { direction: 'inbound', from: 99 },
    { direction: 'inbound', from: null },
  ]

  it('inboundSenderIds ignores outbound rows and dedupes', () => {
    expect(inboundSenderIds(rows)).toEqual([7, 99])
  })

  it('limits lookups to positive int32 ids, including populated and string values', () => {
    const values = [
      0,
      -1,
      3.5,
      2147483648,
      '7/../9',
      '7?x',
      '7e0',
      ' 7',
      '7',
      { id: 7 },
      '2147483647',
    ]
    expect(inboundSenderIds(values.map((from) => ({ direction: 'inbound', from })))).toEqual([
      7, 2147483647,
    ])
  })

  it('storedSender clears outbound and unknown people and keeps known ones', () => {
    expect(rows.map((row) => storedSender(row, names))).toEqual([null, 7, 7, null, null])
  })

  it('senderSubjects dedupes in message order', () => {
    expect(
      senderSubjects([{ from: 8 }, { from: 7 }, { from: { id: 8 } }, { from: null }, null]),
    ).toEqual([
      { relationTo: 'people', value: 8 },
      { relationTo: 'people', value: 7 },
    ])
  })
})
