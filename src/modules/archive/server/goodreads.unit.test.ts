import { expect, it } from 'vitest'

import { goodreadsPlan } from './goodreads'

it('keeps only catalog fields, explicit reads, the native rating and one supplied date', () => {
  const plan = goodreadsPlan(
    '\ufeffBook Id,Title,ISBN,Date Read,Date Added,Read Count,My Rating,Exclusive Shelf,My Review,Private Notes\r\n' +
      '101,"One, ""two""","=""0306406152""",2024/02/29,2000/01/01,3,4.25,read,"omit\r\nthis",secret\r\n' +
      '102,Two,"=""""",,2001/01/01,,0,read,,\r\n103,Three,,,,,0,to-read,,',
  )
  expect(plan.invalid).toBe(0)
  const [first, second, third] = plan.records
  expect(first?.work).toMatchObject({
    title: 'One, "two"',
    identifiers: { isbn13: '9780306406157' },
  })
  expect(first?.events.map((event) => event.occurredAt)).toEqual([
    undefined,
    undefined,
    '2024-02-29T00:00:00.000Z',
    undefined,
  ])
  expect(first?.events.at(-1)).toMatchObject({
    activity: 'rated',
    rating: 4.25,
    ratingScope: 'work',
  })
  expect(second?.events).toEqual([])
  expect(third).toMatchObject({ events: [], work: { status: 'want' } })
  expect(JSON.stringify(plan)).not.toMatch(/omit|secret|2000|2001/)
})

it('quarantines ambiguous IDs, bad dates and ratings and refuses truncated data', () => {
  const header = 'Book Id,Title,Date Read,My Rating,ISBN\n'
  expect(
    goodreadsPlan(header + '1,A,,,\n1,B,,,\n2,C,2023/02/29,,\n3,D,,0.5,\n4,E,,,123\n,F,,,'),
  ).toEqual({ invalid: 6, records: [] })
  for (const csv of ['', 'Title\nA', header + '1,A', header + '2,"unfinished'])
    expect(() => goodreadsPlan(csv)).toThrow()
})
