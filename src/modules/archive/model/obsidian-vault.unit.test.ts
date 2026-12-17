import { describe, expect, it } from 'vitest'

import { ImportInputError } from './import-plan'
import { nameKey } from './obsidian-links'
import { parseObsidianVault } from './obsidian-vault'

const note = (path: string, text = '') => ({ path, text })
const diary = (name: string, text: string) => note(`6- Diary/1901/${name}`, text)
const parse = (
  files: ReturnType<typeof note>[],
  extra: Parameters<typeof parseObsidianVault>[1] = [],
  timeZone = 'UTC',
) => parseObsidianVault(files, extra, timeZone)

const contacts = [
  note(
    'Contacts/ِسارة.md',
    '---\r\naliases:\r\n  - Sara Tester\r\n  - سارة\r\n  - "Sara Tester"\r\ntags:\r\n  - Contact\r\n---\r\nمحادثة\r\n',
  ),
  note('Contacts/Lina Haddad.md', '---\naliases:\n---\n'),
  note('Contacts/Orphan.md', 'no frontmatter'),
  note('Contacts/README.md', 'ignored'),
  note('2- Tags/Contacts/Lina Haddad.md', '---\naliases:\n---\n'),
]

describe('people', () => {
  it('strips a stray leading mark, de-duplicates aliases and skips notes without frontmatter', () => {
    const { people, warnings } = parse(contacts)
    expect(people).toEqual([
      { name: 'سارة', aliases: ['Sara Tester'], notes: 'محادثة' },
      { name: 'Lina Haddad', aliases: [], notes: null },
    ])
    expect(warnings.CONTACT_NO_FRONTMATTER).toBe(1)
  })
})

describe('sources', () => {
  it('reads books with plain, quoted and wikilink authors and flags non-Latin titles', () => {
    const { sources, warnings } = parse([
      note('1- Source Material/Books/Sand Book.md', '---\nauthor: Ada Writer\n---\n'),
      note('1- Source Material/Books/Quoted Book.md', '---\nauthor: "Bo Writer"\n---\n'),
      note('1- Source Material/Books/Linked Book.md', '---\nauthor: "[[Cy Writer|Cy W.]]"\n---\n'),
      note('1- Source Material/Books/كتاب الغيم.md', '---\nauthor: x\n---\n'),
      note('1- Source Material/Books/README.md'),
    ])
    expect(sources.map((source) => [source.title, source.creator, source.language])).toEqual([
      ['Sand Book', 'Ada Writer', 'en'],
      ['Quoted Book', 'Bo Writer', 'en'],
      ['Linked Book', 'Cy W.', 'en'],
      ['كتاب الغيم', 'x', null],
    ])
    expect(warnings.SOURCE_LANGUAGE_UNKNOWN).toBe(1)
  })

  it('reads the extra source from its file name, with or without a type', () => {
    const file = note('- Inbox/Synthetic Film 1999 - Dir Tester.md', 'body')
    const [typed] = parse([], [{ type: 'series', file }]).sources
    const [bare] = parse([], [{ file }]).sources
    const [other] = parse([], [{ file: note('- Inbox/plain note.md') }]).sources
    expect(typed).toMatchObject({
      title: 'Synthetic Film',
      creator: 'Dir Tester',
      type: 'series',
      language: 'en',
    })
    expect(bare?.type).toBe('film')
    expect(other).toMatchObject({ title: 'plain note', creator: null, type: 'other' })
  })
})

describe('diary dates and exclusion', () => {
  it('reads the three file name forms and the English translation', () => {
    const { entries, warnings } = parse([
      diary('1901-02-03.md', 'a'),
      diary('4-3-1901.md', 'b'),
      diary('1901-5-6.md', 'c'),
      diary('1901-02-03.en.md', 'd'),
      diary('1901-13-01.md', 'e'),
      diary('13-13-1901.md', 'f'),
      note('6- Diary/README.md', 'ignored'),
    ])
    expect(entries.map((entry) => [entry.importRef, entry.occurredAt, entry.language])).toEqual([
      ['obsidian:6- Diary/1901/1901-02-03.en.md', '1901-02-03T00:00:00.000Z', 'en'],
      ['obsidian:6- Diary/1901/1901-02-03.md', '1901-02-03T00:00:00.000Z', 'en'],
      ['obsidian:6- Diary/1901/1901-5-6.md', '1901-05-06T00:00:00.000Z', 'en'],
      ['obsidian:6- Diary/1901/4-3-1901.md', '1901-03-04T00:00:00.000Z', 'en'],
    ])
    expect(warnings.DIARY_DATE_INVALID).toBe(2)
  })

  it('skips mail archives and empty bodies and counts them', () => {
    const { entries, warnings } = parse([
      diary('1901-01-01.md', '---\ntags:\n  - gmail-archive\n---\nmail'),
      diary('1901-01-07.md', '---\nTags: [gmail-archive]\n---\nmail'),
      diary('1901-01-02.md', '---\ntags: [generated-with-ai]\n---\nmail'),
      diary('1901-01-03.md', '---\nsource: gmail\n---\nmail'),
      diary('1901-01-04.md', '---\ntags: []\n---\n'),
      diary('1901-01-05.md', ''),
      diary('1901-01-06.md', 'kept'),
    ])
    expect(entries).toHaveLength(1)
    expect(warnings).toMatchObject({ DIARY_EXCLUDED: 4, DIARY_EMPTY_BODY: 2 })
  })
})

describe('diary entry fields', () => {
  it('infers the kind with poem before dream before fiction', () => {
    const dreams = note('3- indexes/Dreams.md', '- [d](../6-%20Diary/1901/1901-01-03.md)\n')
    const { entries } = parse([
      dreams,
      diary('1901-01-01.md', '---\nReference: "[[2- Tags/Poems|Poems]]"\ntags: [fiction]\n---\nx'),
      diary('1901-01-02.md', '---\nReference:\n  - "[[Dreams]]"\n---\nx'),
      diary('1901-01-03.md', 'x'),
      diary('1901-01-04.md', '---\ntags: [Fiction]\n---\nx'),
      diary('1901-01-05.md', '---\nReference: "[[Other]]"\n---\nx'),
      diary('1901-01-06.md', '---\nreference: Poems\n---\nx'),
    ])
    expect(entries.map((entry) => entry.kind)).toEqual([
      'poem',
      'dream',
      'dream',
      'reflection',
      'diary',
      'poem',
    ])
  })

  it('sets needsReview from the scan tags and the title from aliases, heading or date', () => {
    const { entries } = parse([
      diary('1901-01-01.md', '---\ntags: [handwritten-scan]\naliases: [Alias Title]\n---\n# H\nx'),
      diary('1901-01-02.md', '---\ntags: [transcribed-by-ai]\naliases:\n---\n# عنوان **غامق**\nx'),
      diary('1901-01-03.md', 'plain'),
    ])
    expect(entries.map((entry) => [entry.needsReview, entry.title])).toEqual([
      [true, 'Alias Title'],
      [true, 'عنوان غامق'],
      [false, '1901-01-03'],
    ])
  })

  it.each([
    ['# **bold** and __bold__', 'bold and bold'],
    ['# *italic* and _italic_', 'italic and italic'],
    ['# [a link](https://example.com/x) and `code`', 'a link and code'],
    ['# snake_case_name and 2 * 3 * 4', 'snake_case_name and 2 * 3 * 4'],
  ])('reduces the heading %j to the plain title %j', (heading, title) => {
    const { entries } = parse([diary('1901-01-01.md', `${heading}\nx`)])
    expect(entries[0]?.title).toBe(title)
  })

  it('stores writtenAt only when the date carries a time', () => {
    const { entries } = parse([
      diary('1901-01-01.md', '---\nDate: "1901-01-01 - 21:30"\n---\nx'),
      diary('1901-01-02.md', '---\nDate: 1901-01-02 08:05\n---\nx'),
      diary('1901-01-03.md', '---\nDate: 1901-01-03T10:00:00+02:00\n---\nx'),
      diary('1901-01-04.md', '---\nDate: 1901-01-04\n---\nx'),
      diary('1901-01-05.md', 'x'),
    ])
    expect(entries.map((entry) => entry.writtenAt)).toEqual([
      '1901-01-01T21:30:00.000Z',
      '1901-01-02T08:05:00.000Z',
      '1901-01-03T08:00:00.000Z',
      null,
      null,
    ])
  })

  it('reads a date without an offset in the given time zone and keeps explicit offsets', () => {
    const files = [
      diary('1901-01-01.md', '---\nDate: 2025-01-15 12:00\n---\nx'),
      diary('1901-01-02.md', '---\nDate: 2025-07-15 12:00\n---\nx'),
      diary('1901-01-03.md', '---\nDate: 2025-04-24T23:30:00\n---\nx'),
      diary('1901-01-04.md', '---\nDate: 2025-04-25T01:30:00\n---\nx'),
      diary('1901-01-05.md', '---\nDate: 2025-07-15T12:00:00+02:00\n---\nx'),
      diary('1901-01-06.md', '---\nDate: 2025-07-15T12:00:00Z\n---\nx'),
      diary('1901-01-07.md', '---\nDate: 2025-07-15 12:00\n---\nx'),
    ]
    const writtenAt = (zone?: string) =>
      parse(files, [], zone).entries.map((entry) => entry.writtenAt)
    expect(writtenAt('Africa/Cairo')).toEqual([
      '2025-01-15T10:00:00.000Z',
      '2025-07-15T09:00:00.000Z',
      '2025-04-24T21:30:00.000Z',
      '2025-04-24T22:30:00.000Z',
      '2025-07-15T10:00:00.000Z',
      '2025-07-15T12:00:00.000Z',
      '2025-07-15T09:00:00.000Z',
    ])
    expect(writtenAt()).toEqual([
      '2025-01-15T12:00:00.000Z',
      '2025-07-15T12:00:00.000Z',
      '2025-04-24T23:30:00.000Z',
      '2025-04-25T01:30:00.000Z',
      '2025-07-15T10:00:00.000Z',
      '2025-07-15T12:00:00.000Z',
      '2025-07-15T12:00:00.000Z',
    ])
  })

  it('drops a date that is no real instant', () => {
    const { entries } = parse([diary('1901-01-01.md', '---\nDate: 2025-13-45 12:00\n---\nx')])
    expect(entries[0]?.writtenAt).toBeNull()
  })

  it('picks the language from the letters', () => {
    const { entries } = parse([
      diary('1901-01-01.md', 'هذا نص عربي طويل جدا'),
      diary('1901-01-02.md', 'This is long English text'),
      diary('1901-01-03.md', 'نص عربي and some english words'),
    ])
    expect(entries.map((entry) => entry.language)).toEqual(['ar-eg', 'en', 'mixed'])
  })

  it('counts photos and other frontmatter it ignores', () => {
    const { warnings } = parse([
      diary('1901-01-01.md', '---\nphotos: [IMG_1.jpg]\ntranscription: x\n---\ntext'),
    ])
    expect(warnings).toMatchObject({ DIARY_PHOTOS_IGNORED: 1, DIARY_FRONTMATTER_IGNORED: 1 })
  })

  it('reads an empty frontmatter block as no keys', () => {
    const { entries } = parse([diary('1901-01-01.md', '---\n---\ntext')])
    expect(entries.map((entry) => entry.blocks.map((block) => block.text))).toEqual([['text']])
  })

  it.each([
    ['unclosed flow list', '---\ntags: [gmail-archive\n---\nmail'],
    ['bad indentation', '---\ntags:\n  - gmail-archive\n bad: x\n---\nmail'],
    ['a list', '---\n- gmail-archive\n---\nmail'],
    ['a scalar', '---\nfirst part\n---\nsecond'],
    ['a number', '---\n42\n---\nmail'],
  ])('refuses a diary note whose frontmatter is %s', (_, text) => {
    expect(() => parse([diary('1901-01-01.md', text)])).toThrow(ImportInputError)
    expect(() => parse([diary('1901-01-01.md', text)])).toThrow('invalid YAML frontmatter')
  })

  it('refuses a contact or book note whose frontmatter is not a mapping', () => {
    expect(() => parse([note('Contacts/Broken.md', '---\n- a\n---\n')])).toThrow(ImportInputError)
    expect(() => parse([note('1- Source Material/Books/Broken.md', '---\na: [\n---\n')])).toThrow(
      ImportInputError,
    )
  })
})

describe('subjects', () => {
  const kasra = nameKey('ِسارة')
  it('links through names, aliases and contact stubs, and counts the rest', () => {
    const { entries, warnings } = parse([
      ...contacts,
      note('1- Source Material/Books/Sand Book.md', '---\nauthor: Ada\n---\n'),
      diary(
        '1901-01-01.md',
        'a [[سارة]] b [[Sara Tester|S]] c [x](../../../2-%20Tags/Contacts/Lina%20Haddad.md) d [[Sand Book]] e [[Places]] f [[سارة]]',
      ),
    ])
    expect(entries[0]?.subjects).toEqual([
      { relationTo: 'people', key: kasra },
      { relationTo: 'people', key: nameKey('Lina Haddad') },
      { relationTo: 'sources', key: nameKey('Sand Book') },
    ])
    expect(warnings.LINK_NOT_SUBJECT).toBe(1)
  })

  it('refuses a key that names two people', () => {
    const { entries, warnings } = parse([
      note('Contacts/First.md', '---\naliases: [Shared]\n---\n'),
      note('Contacts/Second.md', '---\naliases: [Shared]\n---\n'),
      diary('1901-01-01.md', 'x [[Shared]]'),
    ])
    expect(entries[0]?.subjects).toEqual([])
    expect(warnings.LINK_AMBIGUOUS).toBe(1)
  })

  it('counts a stub that names no contact', () => {
    const { warnings } = parse([note('2- Tags/Contacts/Nobody.md', '---\naliases:\n---\n')])
    expect(warnings.CONTACT_STUB_UNRESOLVED).toBe(1)
  })
})
