import { describe, expect, it } from 'vitest'

import { parseImportArgs } from './import-args'
import { ImportInputError } from './import-plan'

describe('parseImportArgs', () => {
  it('defaults to a dry run and accepts a value that starts with a dash', () => {
    const args = parseImportArgs([
      'obsidian',
      '--vault',
      '/vault',
      '--extra-source-file',
      '- Inbox/Film 1999 - Maker.md',
      '--extra-source-file',
      'film:- Inbox/Other 2000 - Maker.md',
    ])
    expect(args).toEqual({
      importer: 'obsidian',
      apply: false,
      vault: '/vault',
      timeZone: 'UTC',
      extraSources: [
        { type: undefined, path: '- Inbox/Film 1999 - Maker.md' },
        { type: 'film', path: '- Inbox/Other 2000 - Maker.md' },
      ],
    })
  })

  it('reads a lowercase Windows drive path as an untyped file', () => {
    expect(
      parseImportArgs(['obsidian', '--vault', '/v', '--extra-source-file', 'c:\\inbox\\note.md']),
    ).toMatchObject({ extraSources: [{ type: undefined, path: 'c:\\inbox\\note.md' }] })
  })

  it.each([
    [['obsidian', '--vault', '/v', '--apply', '--dry-run']],
    [['obsidian', '--vault', '/v', '--extra-source-file', 'bogus:x.md']],
    [['obsidian']],
    [['timeline', '--bundle', 'a', '--bundle', 'b']],
    [['timeline', '--vault', '/v']],
    [['other']],
    [['obsidian', '--vault', '/v', '--timezone', 'Not/AZone']],
    [['obsidian', '--vault', '/v', '--timezone', '']],
    [['obsidian', '--vault', '/v', '--timezone']],
    [['obsidian', '--vault', '/v', '--timezone', 'UTC', '--timezone', 'Africa/Cairo']],
    [['timeline', '--bundle', 'b.json', '--timezone', 'UTC']],
  ])('rejects %j with an input error', (argv) => {
    expect(() => parseImportArgs(argv)).toThrow(ImportInputError)
  })

  it('reads an IANA time zone for the obsidian importer', () => {
    expect(
      parseImportArgs(['obsidian', '--vault', '/v', '--timezone', 'Africa/Cairo']),
    ).toMatchObject({ timeZone: 'Africa/Cairo' })
  })

  it('reads a timeline apply', () => {
    expect(parseImportArgs(['timeline', '--bundle', 'b.json', '--apply'])).toEqual({
      importer: 'timeline',
      apply: true,
      bundle: 'b.json',
    })
  })
})
