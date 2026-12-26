import { expect, it, vi } from 'vitest'
import { sourceDates, thinking, turnBudget, turnTime } from './time'

it.each([
  ['2026-04-23T21:59:59.000Z', '2026-04-23 23:59:59 GMT+02:00'],
  ['2026-04-23T22:00:00.000Z', '2026-04-24 01:00:00 GMT+03:00'],
  ['2026-10-29T20:59:59.000Z', '2026-10-29 23:59:59 GMT+03:00'],
  ['2026-10-29T21:00:00.000Z', '2026-10-29 23:00:00 GMT+02:00'],
  ['2026-12-31T22:00:00.000Z', '2027-01-01 00:00:00 GMT+02:00'],
])('pairs %s with the Cairo clock across midnight and both DST changes', (utc, local) => {
  const time = turnTime(Date.parse(utc))
  expect(time).toContain(utc)
  expect(time).toContain(local + ' in Africa/Cairo')
})

it.each([
  ['month', '2019-06'],
  ['circa', '2019'],
  ['year', '2019'],
  ['exact', '2019-06-03'],
  ['undated', null],
  [null, null],
])('limits context to %s while keeping the writing day independent', (datePrecision, day) => {
  const occurredAt = '2019-06-03T00:00:00.000Z'
  expect(sourceDates({ occurredAt, datePrecision, writtenAt: null })).toEqual({
    occurredAt: day,
    datePrecision,
    writtenAt: null,
  })
})

it('checks the eight-minute deadline again after an awaited read', async () => {
  const start = Date.now()
  const { within } = turnBudget(new AbortController().signal, start + thinking)
  try {
    vi.setSystemTime(start + 479999)
    await expect(within(async () => true)).resolves.toBe(true)
    await expect(within(async () => vi.setSystemTime(start + 480000))).rejects.toMatchObject({
      reason: 'timeout',
    })
  } finally {
    vi.useRealTimers()
  }
})
