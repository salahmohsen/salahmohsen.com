import { expect, it } from 'vitest'
import type { Shelf } from '../model/browse'
import { browseResults } from './use-browse'

const shelf = (page: number) => ({ page, pages: 2, total: 21, items: [], kinds: {}, years: {} })

function response() {
  let resolve!: (value: Shelf) => void
  let reject!: (error: Error) => void
  const promise = new Promise<Shelf>((success, failure) => {
    resolve = success
    reject = failure
  })
  return { promise, resolve, reject }
}

function overlappingRequests() {
  const results: unknown[] = []
  const receive = browseResults((view) => results.push(view))
  const refresh = response()
  const next = response()
  const first = receive({ page: 1 }, refresh.promise)
  const second = receive({ page: 2 }, next.promise)
  return { results, refresh, next, first, second }
}

it('ignores a failed refresh while the new page is loading', async () => {
  const { results, refresh, next, first, second } = overlappingRequests()
  refresh.reject(new Error('Refresh failed'))
  await first
  expect(results).toEqual([])
  next.resolve(shelf(2))
  await second
  expect(results).toEqual([{ filter: { page: 2 }, shelf: shelf(2) }])
})

it('keeps the new page when the previous refresh fails late', async () => {
  const { results, refresh, next, first, second } = overlappingRequests()
  next.resolve(shelf(2))
  await second
  refresh.reject(new Error('Refresh failed'))
  await first
  expect(results).toEqual([{ filter: { page: 2 }, shelf: shelf(2) }])
})

it('keeps the new page failure when the previous refresh succeeds late', async () => {
  const { results, refresh, next, first, second } = overlappingRequests()
  next.reject(new Error('Page failed'))
  await second
  refresh.resolve(shelf(1))
  await first
  expect(results).toEqual([{ filter: { page: 2 }, failed: true }])
})
