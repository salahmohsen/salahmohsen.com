import { describe, expect, it } from 'vitest'

import { contentFingerprint } from './content-fingerprint'
import {
  containsVerbatimExcerpt,
  extractEntryText,
  hasEntryTextContent,
  normalizeEntryText,
  normalizeForExcerpt,
  plainTextToLexical,
} from './entry-text'

const text = (value: string, format = 0) => ({
  type: 'text',
  version: 1,
  text: value,
  format,
  style: '',
  mode: 'normal',
  detail: 0,
})
const node = (type: string, children: unknown[], extra: Record<string, unknown> = {}) => ({
  type,
  version: 1,
  direction: null,
  format: '',
  indent: 0,
  children,
  ...extra,
})
const paragraph = (...children: unknown[]) => node('paragraph', children)
const root = (...children: unknown[]) => ({ root: node('root', children) })
const item = (...children: unknown[]) => node('listitem', children, { value: 1 })
const list = (listType: string, items: unknown[], start = 1) =>
  node('list', items, { listType, start, tag: listType === 'number' ? 'ol' : 'ul' })
const linebreak = { type: 'linebreak', version: 1 }

describe('extractEntryText', () => {
  it('joins blocks with one newline and keeps empty paragraphs as blank lines', () => {
    expect(
      extractEntryText(root(paragraph(text('أول')), paragraph(), paragraph(text('second')))),
    ).toBe('أول\n\nsecond')
  })

  it('writes every heading size as ## so a size change leaves the text alone', () => {
    const heading = (tag: string) => node('heading', [text('عنوان')], { tag })

    expect(extractEntryText(root(heading('h2')))).toBe('## عنوان')
    expect(extractEntryText(root(heading('h3')))).toBe('## عنوان')
  })

  it('prefixes every quote line, including line breaks and block children', () => {
    const lineBroken = node('quote', [text('a'), linebreak, text('b')])
    const blocks = node('quote', [paragraph(text('one')), paragraph(), paragraph(text('two'))])

    expect(extractEntryText(root(lineBroken))).toBe('> a\n> b')
    expect(extractEntryText(root(blocks))).toBe('> one\n>\n> two')
  })

  it('numbers lists from start, indents nested lists and leaves wrapper items unnumbered', () => {
    const nested = list(
      'number',
      [item(text('three')), item(list('bullet', [item(text('inner'))])), item(text('four'))],
      3,
    )

    expect(extractEntryText(root(nested))).toBe('3. three\n  - inner\n4. four')
    expect(extractEntryText(root(list('check', [item(text('done'))])))).toBe('- done')
  })

  it('advances the ordinal for an empty ordered item', () => {
    const ordered = list('number', [item(text('a')), item(), item(text('c'))])

    expect(extractEntryText(root(ordered))).toBe('1. a\n3. c')
  })

  it('keeps the ordinal when a wrapper item holds a nested list of empty items', () => {
    const wrapper = item(list('bullet', [item()]))
    const ordered = list('number', [item(text('a')), wrapper, item(text('c'))])

    expect(extractEntryText(root(ordered))).toBe('1. a\n2. c')
  })

  it('keeps link text, drops the URL, strips inline formatting and keeps tabs', () => {
    const link = node('link', [text('رابط', 1)], { fields: { url: 'https://example.com' } })
    const tab = { ...text('\t'), type: 'tab' }

    expect(extractEntryText(root(paragraph(text('see '), link, tab, text('x', 2))))).toBe(
      'see رابط\tx',
    )
  })

  it('drops decorator nodes and walks unknown wrappers', () => {
    expect(
      extractEntryText(
        root(
          { type: 'horizontalrule', version: 1 },
          { type: 'upload', version: 1, value: 3 },
          node('custom-wrapper', [paragraph(text('inside'))]),
        ),
      ),
    ).toBe('inside')
  })

  it('returns an empty string for a blank document and undefined for a non-Lexical value', () => {
    expect(extractEntryText(root(paragraph(text('   ')), paragraph()))).toBe('')
    for (const value of [null, undefined, 'text', {}, { root: null }, { root: { type: 'x' } }]) {
      expect(extractEntryText(value)).toBeUndefined()
    }
    expect(extractEntryText({ root: { type: 'root', children: 'nope' } })).toBeUndefined()
  })
})

describe('hasEntryTextContent', () => {
  it('is false for non-Lexical, empty, blank and invisible-only bodies', () => {
    const empty = (type: string) => node(type, [])
    for (const value of [
      null,
      'text',
      {},
      root(),
      root(paragraph(text(' \u200B\n'))),
      root(empty('heading')),
      root(empty('quote')),
      root(list('bullet', [item()])),
    ]) {
      expect(hasEntryTextContent(value)).toBe(false)
    }
  })

  it('is true for text that looks like a block prefix', () => {
    for (const literal of ['1.', '-', '##']) {
      expect(hasEntryTextContent(root(paragraph(text(literal))))).toBe(true)
    }
  })
})

describe('formatting invariance', () => {
  const entry = (body: unknown) => ({ title: 't', kind: 'diary', bodyText: extractEntryText(body) })

  it('keeps the text and fingerprint when bold, italic, links or heading size change', () => {
    const plain = root(
      node('heading', [text('عنوان')], { tag: 'h2' }),
      paragraph(text('some words')),
    )
    const styled = root(
      node('heading', [text('عنوان')], { tag: 'h3' }),
      paragraph(
        text('some ', 1),
        node('link', [text('words', 2)], { fields: { url: 'https://example.com' } }),
      ),
    )

    expect(extractEntryText(styled)).toBe(extractEntryText(plain))
    expect(contentFingerprint(entry(styled))).toBe(contentFingerprint(entry(plain)))
  })

  it('changes the fingerprint when a paragraph becomes a quote', () => {
    const paragraphBody = root(paragraph(text('words')))
    const quoteBody = root(node('quote', [text('words')]))

    expect(contentFingerprint(entry(quoteBody))).not.toBe(contentFingerprint(entry(paragraphBody)))
  })
})

describe('plainTextToLexical', () => {
  const samples = [
    '',
    '   ',
    'one line',
    'سطر أول\nline two',
    'trailing spaces   \n\n\nafter blank lines\n',
    '\r\nCRLF\r\nlines\r',
    'cafe\u0301 and café',
    'مُحَمَّد  with harakat',
    '- looks like a list\n1. and a number\n> and a quote\n## and a heading',
    'tab\there\n\tindented',
    '\u200Fمرحبا\u200F RLM marks',
    'line one\n  \n  line three  ',
  ]

  it.each(samples)('round-trips %j through extractEntryText', (sample) => {
    expect(extractEntryText(plainTextToLexical(sample))).toBe(normalizeEntryText(sample))
  })

  it('normalizes idempotently', () => {
    for (const sample of samples) {
      expect(normalizeEntryText(normalizeEntryText(sample))).toBe(normalizeEntryText(sample))
    }
  })
})

describe('containsVerbatimExcerpt', () => {
  it('strips bidi and zero-width marks before NFC and collapses whitespace', () => {
    expect(normalizeForExcerpt('\u200Fمر\u200Bحبا\u202B  بالعالم\u00A0\n\u061Cكلها')).toBe(
      'مرحبا بالعالم كلها',
    )
    expect(normalizeForExcerpt('cafe\u200B\u0301')).toBe('café')
  })

  it('strips one block prefix per line and keeps look-alike content', () => {
    expect(normalizeForExcerpt('## head\n> quote\n- item\n  1. one\n>\n-5 #tag 1.5')).toBe(
      'head quote item one -5 #tag 1.5',
    )
  })

  it('matches an Arabic or English excerpt across heading, quote and list formatting', () => {
    const entry = '## عنوان\n> قال لي إنه سيأتي غدا\n- first step\n2. second step'

    expect(containsVerbatimExcerpt(entry, 'قال لي إنه سيأتي غدا')).toBe(true)
    expect(containsVerbatimExcerpt(entry, 'عنوان قال لي')).toBe(true)
    expect(containsVerbatimExcerpt(entry, 'first   step')).toBe(true)
    expect(containsVerbatimExcerpt(entry, 'second first')).toBe(false)
    expect(containsVerbatimExcerpt(entry, '   \u200F ')).toBe(false)
  })
})

describe('links and uploads in a body', () => {
  const text = (value: string, format = 0) => ({ type: 'text', text: value, format })
  const link = (...children: unknown[]) => ({
    type: 'link',
    fields: { linkType: 'internal', doc: { relationTo: 'people', value: 1 } },
    children,
  })
  const body = (...children: unknown[]) => ({ root: { type: 'root', children } })

  it('adds nothing for an upload node and rejects an upload-only body', () => {
    const upload = { type: 'upload', value: 3, relationTo: 'private-media' }
    expect(extractEntryText(body(upload))).toBe('')
    expect(hasEntryTextContent(body(upload))).toBe(false)
    expect(extractEntryText(body({ type: 'paragraph', children: [text('a')] }, upload))).toBe('a')
  })

  it('keeps the text of a link with formatted children verbatim', () => {
    const paragraph = {
      type: 'paragraph',
      children: [text('a '), link(text('b', 1), text('c', 2)), text(' d')],
    }
    expect(extractEntryText(body(paragraph))).toBe('a bc d')
  })

  it('reads a link inside a heading and a list item', () => {
    const heading = { type: 'heading', children: [text('h '), link(text('x'))] }
    const list = {
      type: 'list',
      listType: 'bullet',
      children: [{ type: 'listitem', children: [link(text('y')), text(' z')] }],
    }
    expect(extractEntryText(body(heading, list))).toBe('## h x\n- y z')
  })
})
