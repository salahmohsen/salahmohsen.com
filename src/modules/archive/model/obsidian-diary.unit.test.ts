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

describe('body links', () => {
  const contact = note('Contacts/Mina Halim.md', '---\naliases:\n  - Mina H\n---\n')
  const book = note('1- Source Material/Books/Sand Book.md', '---\n---\n')
  const twin = note('Contacts/Nadia Karim.md', '---\naliases:\n  - Shared\n---\n')
  const twin2 = note('Contacts/Tarek Hossam.md', '---\naliases:\n  - Shared\n---\n')

  const linksOf = (files: ReturnType<typeof note>[]) =>
    Object.fromEntries(
      parse([contact, book, twin, twin2, ...files]).entries.map((entry) => [
        entry.importRef.split('/').pop(),
        entry.links,
      ]),
    )

  it('points links at people, sources and diary notes by stem and by day, and drops the rest', () => {
    const links = linksOf([
      diary(
        '1901-01-01.md',
        '[[Mina H]] [[Sand Book]] [[1901-01-02]] [[6- Diary/1901-01-02]] [[Shared]] [[Nowhere]]',
      ),
      diary('1901-01-02.md', '[[1901-01-02]] [[02-01-1901]]'),
    ])
    expect(links['1901-01-01.md']).toEqual([
      { relationTo: 'people', key: 'mina halim' },
      { relationTo: 'sources', key: 'sand book' },
      { relationTo: 'entries', importRef: 'obsidian:6- Diary/1901/1901-01-02.md' },
      { relationTo: 'entries', importRef: 'obsidian:6- Diary/1901/1901-01-02.md' },
      null,
      null,
    ])
    expect(links['1901-01-02.md']).toEqual([
      { relationTo: 'entries', importRef: 'obsidian:6- Diary/1901/1901-01-02.md' },
      { relationTo: 'entries', importRef: 'obsidian:6- Diary/1901/1901-01-02.md' },
    ])
  })

  it('gives null for a day shared by an Arabic note and its .en twin', () => {
    const links = linksOf([
      diary('1901-01-01.md', '[[01-02-1901]]'),
      diary('1901-02-01.md', 'x'),
      diary('1901-02-01.en.md', 'x'),
    ])
    expect(links['1901-01-01.md']).toEqual([null])
  })
})
