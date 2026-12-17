import { describe, expect, it } from 'vitest'

import { diary, note, parse } from '../../../../test/obsidian-vault.test-utils'

const writtenAt = (dates: string[], zone?: string) =>
  parse(
    dates.map((date, at) => diary(`1901-01-0${at + 1}.md`, `---\nDate: ${date}\n---\nx`)),
    [],
    zone,
  ).entries.map((entry) => entry.writtenAt)

describe('diary timestamps', () => {
  it.each([
    ['a day that rolls into March', '2025-02-30 12:00'],
    ['the same day with an offset', '2025-02-30T12:00:00+02:00'],
    ['hour 24', '2025-02-28 24:00'],
    ['a month that does not exist', '2025-13-01 12:00'],
  ])('drops %s', (_, date) => {
    expect(writtenAt([date])).toEqual([null])
  })

  it('keeps fractional seconds with and without an offset', () => {
    const dates = [
      '2025-07-15 12:00:00.123',
      '1901-01-02T08:05:09.5',
      '2025-07-15T12:00:00.250+02:00',
    ]
    expect(writtenAt(dates, 'Africa/Cairo')).toEqual([
      '2025-07-15T09:00:00.123Z',
      '1901-01-02T06:05:09.500Z',
      '2025-07-15T10:00:00.250Z',
    ])
    expect(writtenAt(dates)).toEqual([
      '2025-07-15T12:00:00.123Z',
      '1901-01-02T08:05:09.500Z',
      '2025-07-15T10:00:00.250Z',
    ])
  })
})

describe('dream index links', () => {
  it('scopes a link with a folder to its path and a bare link to the note name', () => {
    const dreams = note(
      '3- indexes/Dreams.md',
      '- [d](../6-%20Diary/1901/1901-01-03.md)\n- [[6- Diary/1901/1901-01-04]]\n- [[1901-01-05]]\n',
    )
    const other = (name: string) => note(`6- Diary/1902/${name}`, 'x')
    const { entries } = parse([
      dreams,
      diary('1901-01-03.md', 'x'),
      other('1901-01-03.md'),
      diary('1901-01-04.md', 'x'),
      other('1901-01-04.md'),
      diary('1901-01-05.md', 'x'),
      other('1901-01-05.md'),
    ])
    expect(entries.map((entry) => [entry.importRef.slice(-18), entry.kind])).toEqual([
      ['1901/1901-01-03.md', 'dream'],
      ['1901/1901-01-04.md', 'dream'],
      ['1901/1901-01-05.md', 'dream'],
      ['1902/1901-01-03.md', 'diary'],
      ['1902/1901-01-04.md', 'diary'],
      ['1902/1901-01-05.md', 'dream'],
    ])
  })
})
