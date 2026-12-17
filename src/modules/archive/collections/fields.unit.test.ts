import { describe, expect, it } from 'vitest'

import { validateChapterEnd } from './fields'

const check = (end: unknown, start: unknown) =>
  validateChapterEnd(
    end as never,
    {
      req: { t: (key: string) => key },
      required: false,
      siblingData: { startDate: start },
    } as never,
  )

describe('validateChapterEnd', () => {
  it('accepts an end on or after the start, including the same day at another time', () => {
    expect(check('2020-05-02T00:00:00.000Z', '2020-05-01T00:00:00.000Z')).toBe(true)
    expect(check('2020-05-01T00:00:00.000Z', '2020-05-01T23:59:00.000Z')).toBe(true)
  })

  it('rejects an end on an earlier day', () => {
    expect(check('2020-04-30T00:00:00.000Z', '2020-05-01T00:00:00.000Z')).toBe(
      'A chapter cannot end before it starts.',
    )
  })

  it('accepts an empty end and leaves a missing or invalid start to its own field', () => {
    expect(check(undefined, '2020-05-01T00:00:00.000Z')).toBe(true)
    expect(check(null, '2020-05-01T00:00:00.000Z')).toBe(true)
    expect(check('2020-05-01T00:00:00.000Z', undefined)).toBe(true)
    expect(check('2020-05-01T00:00:00.000Z', 'garbage')).toBe(true)
  })

  it('reports an impossible calendar date without throwing', () => {
    expect(check('2025-02-30T00:00:00.000Z', '2025-01-01T00:00:00.000Z')).toBe(
      '2025-02-30 is not a real calendar date.',
    )
    expect(() => check('not-a-date', '2025-01-01T00:00:00.000Z')).not.toThrow()
    expect(check('not-a-date', '2025-01-01T00:00:00.000Z')).not.toBe(true)
  })
})
