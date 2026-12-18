import { describe, it, expect } from 'vitest'

import { editionKeys } from './catalog'
import { bookWork, attribution, brandImage } from './lookup'
import { accountApproval, historyStart, parsePage, traktPages } from './trakt'

describe('provider decoding', () => {
  it('requires the previewed Trakt account even before the first checkpoint', () => {
    const receipt = accountApproval('test', 'A', false)
    expect(() => accountApproval('test', 'A', true)).toThrow()
    expect(() => accountApproval('test', 'B', true, receipt)).toThrow()
    expect(accountApproval('test', 'A', true, receipt)).toBe(receipt)
  })
  it('reads beyond short pages and rejects missing, incomplete and repeated pages', async () => {
    const { append, records } = traktPages()
    const page = (index: number, id?: number) =>
      Response.json(
        id
          ? [
              {
                id,
                type: 'movie',
                movie: { ids: { trakt: 77 }, title: 'Example' },
                watched_at: '2024-02-01T12:30:00Z',
              },
            ]
          : [],
        {
          headers: {
            'x-pagination-page': String(index),
            'x-pagination-page-count': '2',
            'x-pagination-item-count': '2',
          },
        },
      )
    const truncated = traktPages()
    await truncated.append('history', 1, page(1, 1))
    const end = page(2)
    end.headers.set('x-pagination-page-count', '1')
    await expect(truncated.append('history', 2, end)).rejects.toThrow()
    expect(await append('history', 1, page(1, 1))).toBe(true)
    await expect(append('history', 2, page(2))).rejects.toThrow()
    await expect(append('history', 2, page(1, 2))).rejects.toThrow()
    await expect(append('history', 2, page(2, 1))).rejects.toThrow()
    await expect(append('history', 2, Response.json([]))).rejects.toThrow()
    expect(await append('history', 2, page(2, 2))).toBe(true)
    expect(await append('history', 3, page(3))).toBe(false)
    expect(records.size).toBe(2)
  })
  it('preserves adjacent 64-bit plays and rejects malformed or incomplete pages', () => {
    const play = (id: string) =>
      `{"id":${id},"watched_at":"2025-01-02T00:00:00Z","type":"movie","movie":{"title":"Synthetic","ids":{"trakt":5}}}`
    const plays = ['9223372036854775806', '9223372036854775807']
    expect(
      parsePage('[' + plays.map(play).join(',') + ']', 'history').map(
        (row) => row.events[0]?.externalEventKey,
      ),
    ).toEqual(plays.map((id) => 'history:' + id))
    for (const input of ['{}', '[{}]', '[', '[' + play('1.5') + ']'])
      expect(() => parsePage(input, 'history')).toThrow()
  })
  it('uses a day of overlap, forces daily catch-up and handles time moving backwards', () => {
    const now = Date.UTC(2026, 9, 17)
    expect(historyStart(now)).toBeUndefined()
    expect(historyStart(now, now - 1000, now - 2000)).toBe('2026-10-15T23:59:59.000Z')
    expect(historyStart(now, now - 1000, now - 86400000)).toBeUndefined()
    expect(historyStart(now, now + 1, now)).toBeUndefined()
  })
  it('validates ISBN pairs, including X, without inventing a short 979 code', () => {
    expect(editionKeys(['0-8044-2957-X'])).toEqual({
      isbn10: '080442957X',
      isbn13: '9780804429573',
    })
    expect(editionKeys(['9791090636071'])).toEqual({ isbn13: '9791090636071' })
    expect(() => editionKeys(['0306406152', '9780804429573'])).toThrow()
    expect(() => editionKeys(['0306406153'])).toThrow()
  })
  it('returns a prominent volume link and both attribution contracts without importing reader data', () => {
    const book = bookWork({
      id: 'test_1',
      volumeInfo: {
        title: 'Synthetic',
        authors: ['Invented'],
        publishedDate: '2001-05',
        industryIdentifiers: [{ type: 'ISBN_10', identifier: '0306406152' }],
      },
      userInfo: { review: 'omit' },
    })
    expect(book).toMatchObject({
      url: 'https://books.google.com/books?id=test_1',
      edition: { year: 2001 },
      identifiers: { isbn13: '9780306406157' },
    })
    expect(JSON.stringify(book)).not.toContain('omit')
    expect(attribution.book.display).toContain('Powered by Google')
    expect(attribution.screen.display).toContain('not endorsed or certified by TMDB')
  })
})
it('uses official provider graphics without forwarding untrusted URLs or query parameters', () => {
  const asset = '/assets/2/v4/logos/v2/blue_short-version.svg'
  expect(
    brandImage(
      '<img src="https://other.invalid' + asset + '"><a href="' + asset + '?discard=1">',
      'screen',
    ),
  ).toBe('https://www.themoviedb.org' + asset)
  expect(brandImage('<img src="/books/images/poweredbygoogle.png">', 'book')).toBe(
    'https://developers.google.com/books/images/poweredbygoogle.png',
  )
  expect(() => brandImage('<img src="//other.invalid/poweredby.png">', 'book')).toThrow()
})
