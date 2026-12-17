import { describe, expect, it } from 'vitest'

import { diary, note, parse } from '../../../../test/obsidian-vault.test-utils'
import { ImportInputError } from './import-plan'
import { splitFrontmatter } from './obsidian-frontmatter'

describe('frontmatter fence', () => {
  it.each([
    ['a diary note', diary('1901-01-01.md', '---\ntags: [gmail-archive]\nsource: gmail\nbody')],
    ['a contact note', note('Contacts/Broken.md', '---\naliases:\nbody')],
    ['a book note', note('1- Source Material/Books/Broken.md', '---\nauthor: x\n')],
  ])('refuses %s whose fence is never closed', (_, file) => {
    expect(() => parse([file])).toThrow(ImportInputError)
    expect(() => parse([file])).toThrow('unclosed YAML frontmatter')
  })

  it('refuses an unclosed fence after a byte order mark and with CRLF line ends', () => {
    expect(() => splitFrontmatter('﻿---\r\nsource: gmail')).toThrow('unclosed YAML frontmatter')
    expect(() => splitFrontmatter('---')).toThrow('unclosed YAML frontmatter')
  })

  it('reads a note without a fence, or whose first line only starts with dashes, as plain text', () => {
    expect(splitFrontmatter('--- not a fence\ntext')).toEqual({
      data: undefined,
      body: '--- not a fence\ntext',
    })
    expect(splitFrontmatter('plain')).toEqual({ data: undefined, body: 'plain' })
  })
})
