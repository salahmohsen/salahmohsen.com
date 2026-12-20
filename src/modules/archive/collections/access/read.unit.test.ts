import { expect, it } from 'vitest'
import { pageInput, searchOriginals, searchPage } from './read'

it('bounds dense results, counts only matches for paging and preserves invitation order', () => {
  const passage = { body: 'ش'.repeat(400) + 'garden '.repeat(24) }
  const rows = new Map(
    Array.from({ length: 6000 }, (_, i) => [i + 1, i % 2 ? passage : { body: 'tree' }] as const),
  )
  const first = searchPage(rows, pageInput.parse({ term: 'garden' }))
  expect(first.nextOffset).toBe(50)
  expect(first.matches).toHaveLength(50)
  expect(first.matches.at(-1)?.entryId).toBe(100)
  expect(Buffer.byteLength(JSON.stringify(first))).toBeLessThan(15000)
  const next = searchPage(rows, pageInput.parse({ term: 'garden', offset: first.nextOffset }))
  expect(next.matches[0]).toMatchObject({ entryId: 102, count: 24 })
  expect(next.matches[0]?.offsets).toHaveLength(20)
  const last = searchPage(rows, { term: 'garden', offset: 2950 })
  expect(last.matches.at(-1)?.entryId).toBe(6000)
  expect(last.nextOffset).toBeNull()
  expect(searchPage(rows, { term: 'orchard', offset: 0 })).toEqual({
    matches: [],
    nextOffset: null,
  })
  expect(searchOriginals(rows, 'garden', [4, 1, 2])).toEqual({
    matches: [first.matches[1], first.matches[0]],
  })
})
