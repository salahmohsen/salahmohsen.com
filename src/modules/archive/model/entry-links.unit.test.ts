import { describe, expect, it } from 'vitest'

import { linkedSubjects, linksTo, mergeEntrySubjects, rewriteLinks } from './entry-links'

const text = (value: string, format = 0) => ({
  type: 'text',
  text: value,
  format,
  style: '',
  mode: 'normal',
  detail: 0,
})

const internal = (relationTo: string, value: unknown, children = [text('x')]) => ({
  type: 'link',
  fields: { linkType: 'internal', newTab: false, doc: { relationTo, value } },
  children,
})

const custom = {
  type: 'link',
  fields: { linkType: 'custom', url: 'https://example.com' },
  children: [text('c')],
}

const doc = (...children: unknown[]) => ({
  root: { type: 'root', children: [{ type: 'paragraph', children }] },
})

describe('linkedSubjects', () => {
  it('lists people and sources once, in order, from scalar and populated values', () => {
    const body = doc(
      internal('sources', 3),
      internal('people', { id: 7 }),
      internal('people', 7),
      custom,
      internal('entries', 1),
      internal('life-events', 2),
      { type: 'heading', children: [internal('people', '9')] },
    )
    expect(linkedSubjects(body)).toEqual([
      { relationTo: 'sources', value: 3 },
      { relationTo: 'people', value: 7 },
      { relationTo: 'people', value: '9' },
    ])
  })

  it('returns nothing for a malformed body', () => {
    expect(linkedSubjects(null)).toEqual([])
    expect(linkedSubjects({ root: null })).toEqual([])
  })
})

describe('mergeEntrySubjects', () => {
  it('keeps manual subjects first and dedupes number against string ids', () => {
    const merged = mergeEntrySubjects(
      [
        { relationTo: 'people', value: { id: 5 } },
        { relationTo: 'sources', value: 1 },
      ],
      [
        { relationTo: 'people', value: '5' },
        { relationTo: 'people', value: 6 },
      ],
    )
    expect(merged).toEqual([
      { relationTo: 'people', value: 5 },
      { relationTo: 'sources', value: 1 },
      { relationTo: 'people', value: 6 },
    ])
  })
})

describe('rewriteLinks', () => {
  it('unwraps a link and merges equal-format neighbors', () => {
    const body = doc(text('a '), internal('people', 1, [text('b')]), text(' c'))
    const result = rewriteLinks(body, () => null) as ReturnType<typeof doc>
    expect(result.root.children[0]?.children).toEqual([text('a b c')])
  })

  it('does not merge a different format', () => {
    const body = doc(text('a '), internal('people', 1, [text('b', 1)]), text(' c'))
    const result = rewriteLinks(body, () => null) as ReturnType<typeof doc>
    expect(result.root.children[0]?.children).toEqual([text('a '), text('b', 1), text(' c')])
  })

  it('keeps a node with the fields returned and leaves the input untouched', () => {
    const body = doc(internal('people', 1))
    const result = rewriteLinks(body, (fields) => ({ ...fields, newTab: true })) as ReturnType<
      typeof doc
    >
    expect(
      (result.root.children[0]?.children[0] as { fields: { newTab: boolean } }).fields.newTab,
    ).toBe(true)
    expect(JSON.stringify(body)).not.toContain('"newTab":true')
  })

  it('leaves adjacent text untouched when nothing is unwrapped', () => {
    const body = doc(text('a'), text('b'))
    expect(rewriteLinks(body, (fields) => fields)).toEqual(body)
  })
})

describe('linksTo', () => {
  it('finds an internal link by collection and id across id types', () => {
    const body = doc(internal('people', { id: 7 }))
    expect(linksTo(body, 'people', '7')).toBe(true)
    expect(linksTo(body, 'sources', 7)).toBe(false)
    expect(linksTo(body, 'people', 8)).toBe(false)
  })
})
