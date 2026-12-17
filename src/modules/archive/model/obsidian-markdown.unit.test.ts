import { describe, expect, it } from 'vitest'

import { nameKey } from './obsidian-links'
import {
  linkObsidianMarkdown,
  prepareObsidianMarkdown,
  renderObsidianLinks,
} from './obsidian-markdown'

describe('renderObsidianLinks', () => {
  it('renders wikilinks to their label or basename and lists target keys', () => {
    const { text, targetKeys } = renderObsidianLinks(
      'a [[Lina Haddad|Lina]] b [[2- Tags/Places#Cairo]] c [[ِسارة]] d ![[img.png]]',
    )
    expect(text).toBe('a Lina b Places c ِسارة d ')
    expect(targetKeys).toEqual([nameKey('Lina Haddad'), 'places', nameKey('سارة')])
  })

  it('resolves relative links by basename, decoding the URL and ignoring the broken path', () => {
    const { text, targetKeys } = renderObsidianLinks(
      '[لينا](../../../2-%20Tags/Contacts/Lina%20Haddad.md) and [site](https://example.com/a.md)',
    )
    expect(text).toBe('لينا and [site](https://example.com/a.md)')
    expect(targetKeys).toEqual([nameKey('Lina Haddad')])
  })

  it('keeps a malformed escape raw and counts a link that is no note as malformed', () => {
    expect(renderObsidianLinks('[x](bad%ZZ/Name.md)').targetKeys).toEqual(['name'])
    const nested = renderObsidianLinks('[outer [inner](../Inner.md) tail](https://x)(oops)')
    expect(nested.text).toContain('inner')
    const broken = renderObsidianLinks('[label](photo.png) [other [a](B.md)](c)')
    expect(broken.text).toBe('label other a')
    expect(broken.warnings.LINK_MALFORMED).toBeGreaterThanOrEqual(1)
  })

  it('drops relative images whole and keeps external images', () => {
    const { text, warnings } = renderObsidianLinks(
      'a ![alt](pics/one.png) b ![](two.png) c ![site](https://example.com/p.png)',
    )
    expect(text).toBe('a  b  c ![site](https://example.com/p.png)')
    expect(warnings.LINK_MALFORMED).toBeUndefined()
  })

  it('turns autolinks into Markdown links', () => {
    expect(renderObsidianLinks('see <https://example.com/x>').text).toBe(
      'see [https://example.com/x](https://example.com/x)',
    )
  })
})

describe('prepareObsidianMarkdown', () => {
  it('maps heading levels to the two the editor has', () => {
    const { blocks } = prepareObsidianMarkdown('# a\n## b\n### c\n#### d\n###### e')
    expect(blocks.map((block) => block.text)).toEqual(['## a', '## b', '### c', '### d', '### e'])
  })

  it('keeps adjacent prose lines in one block and blank lines as block boundaries', () => {
    const { blocks } = prepareObsidianMarkdown('one  \ntwo\\\nthree\n\n\n\nfour\r\nfive')
    expect(blocks).toEqual([
      { type: 'prose', text: 'one\ntwo\nthree' },
      { type: 'prose', text: 'four\nfive' },
    ])
  })

  it('keeps list and quote runs together and nests by indentation', () => {
    const { blocks } = prepareObsidianMarkdown('intro\n- a\n  - b\n1. c\n> q1\n> q2\nafter')
    expect(blocks).toEqual([
      { type: 'prose', text: 'intro' },
      { type: 'markdown', text: '- a\n  - b\n1. c' },
      { type: 'markdown', text: '> q1\n> q2' },
      { type: 'prose', text: 'after' },
    ])
  })

  it('drops thematic breaks and counts them, and counts footnotes left literal', () => {
    const { blocks, warnings } = prepareObsidianMarkdown('a\n---\nb\n***\nnote[^1]')
    expect(blocks.map((block) => block.text)).toEqual(['a', 'b', 'note[^1]'])
    expect(warnings).toMatchObject({ MD_HR_DROPPED: 2, MD_FOOTNOTE_LITERAL: 1 })
  })

  it('returns no block for a body of blank lines', () => {
    expect(prepareObsidianMarkdown('\n \n\t\n').blocks).toEqual([])
  })
})

describe('linkObsidianMarkdown', () => {
  it('turns each vault link into a placeholder link numbered by its place in targetKeys', () => {
    const { text, targetKeys } = linkObsidianMarkdown(
      'a [[Mina Halim]] b [[Mina Halim|Mina]] c [[6- Diary/2023-10-28]] d [Label](Note.md) e [site](https://example.com)',
    )
    expect(text).toBe(
      'a [Mina Halim](obsidian-link:0) b [Mina](obsidian-link:1) c [2023-10-28](obsidian-link:2) d [Label](obsidian-link:3) e [site](https://example.com)',
    )
    expect(targetKeys).toEqual(['mina halim', 'mina halim', '2023-10-28', 'note'])
  })

  it('writes display text that holds a bracket as plain text', () => {
    expect(linkObsidianMarkdown('[[Mina Halim|a [b]]]').text).toBe('a [b]')
  })

  it('leaves placeholders alone on every pass and matches renderObsidianLinks keys', () => {
    const source = '[[A|x]] [[B]] [[A]]'
    expect(linkObsidianMarkdown(source).targetKeys).toEqual(renderObsidianLinks(source).targetKeys)
    expect(linkObsidianMarkdown(source).text).toBe(
      '[x](obsidian-link:0) [B](obsidian-link:1) [A](obsidian-link:2)',
    )
  })

  it('keeps placeholders inside headings, quotes, lists and bold text', () => {
    const { blocks } = prepareObsidianMarkdown(
      '## [[Mina Halim]]\n\n> see [[Nadia Karim]]\n\n- [[Tarek Hossam]]\n\n**[[Mina Halim|Mina]]**',
    )
    expect(blocks.map((block) => block.text)).toEqual([
      '## [Mina Halim](obsidian-link:0)',
      '> see [Nadia Karim](obsidian-link:1)',
      '- [Tarek Hossam](obsidian-link:2)',
      '**[Mina](obsidian-link:3)**',
    ])
  })
})
