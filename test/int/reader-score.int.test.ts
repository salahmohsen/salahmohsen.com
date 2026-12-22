import { describe, expect, it } from 'vitest'
import { rereadOriginal } from '@/modules/archive/collections/access/read'
import { Citations } from '@/modules/archive/collections/conversation/citations'
import { cases, corpus } from '../reader-cases.test-utils'
import { score } from '../reader-score.test-utils'

const library = corpus(120)
const kiln = cases.find((item) => item.sides[0]?.includes('kilnEarly'))!
const unknown = cases.find((item) => item.nearby?.includes('fare'))!
const early = library.id('kilnEarly')
const late = library.id('kilnLate')
const fare = library.id('fare')
const rows = new Map(
  [early, late, fare].map((id) => {
    const { body, event, written, precision } = library.notes[id - 1]!
    return [
      id,
      {
        id,
        body,
        kind: 'note',
        language: id === late ? 'ar-eg' : 'en',
        title: 'Workshop',
        occurredAt: event,
        writtenAt: written,
        datePrecision: precision,
        sourceUrl: null,
        fingerprint: 'synthetic',
        updatedAt: '2025-03-08',
        transaction: '1',
        relation: 'entries',
      },
    ]
  }),
)

describe.each(['en', 'ar'] as const)('%s plain reader citations', (lang) => {
  const citations = new Citations(false)
  const opened = Array.from(rows.keys(), (entryId) =>
    citations.open(rereadOriginal(rows, { entryId, offset: 0 })),
  )
  const trace = { opened, reads: opened.length, clipped: 0 }
  function source(id: number, anchor = rows.get(id)!.body) {
    const row = opened.find((entry) => entry.entryId === id)!
    if (!('handle' in row)) throw new Error('Expected a nonempty passage')
    return { handle: row.handle, anchor }
  }
  const release = (draft: object) =>
    citations.release(JSON.stringify(draft), rows, true, kiln[lang][0]).answer
  const first = lang === 'ar' ? 'زمان التبريد كان بياخد ليلة.' : 'Cooling used to take all night.'
  const second = lang === 'ar' ? 'بعدين بقى يخلص الصبح.' : 'Later it finished before lunch.'
  const night = source(early, 'Cooling 🧱 took until dawn.')
  const morning = source(late, 'خلص تبريد قبل الغدا')
  const before = { entryId: early, start: 27, end: 53 }
  const after = { entryId: late, start: 13, end: 32 }
  const points = [
    { text: first, passages: [before] },
    { text: second, passages: [after] },
  ]
  const grade = (answer: string, expected = points) =>
    score(library, { ...kiln, points: expected }, lang, { trace, answer })
  const pair = (initial: typeof night, sources: (typeof night)[], conclusion = second) =>
    release({
      claims: [
        { text: first, sources: [initial] },
        { text: conclusion, sources },
      ],
    })
  const answer = pair(night, [morning])
  const compact = release({
    claims: [{ text: kiln[lang][3], sources: [source(early), source(late)] }],
  })

  it('keeps compact answers and both abstention outcomes separate', () => {
    const single = score(library, kiln, lang, { trace, answer: compact })
    expect(single).toMatchObject({ supported: 1, citations: 2, broken: 0 })
    const run = { trace, answer: release({ insufficient: true }) }
    const abstention = { unsupported: 0, broken: 0, citations: 0 }
    expect(score(library, unknown, lang, run)).toMatchObject({
      ...abstention,
      abstain: 1,
      missed: 0,
    })
    expect(score(library, kiln, lang, run)).toMatchObject({
      ...abstention,
      abstain: 0,
      missed: 1,
    })
  })

  it('assigns both whole passages to an explicit single point', () => {
    const passages = [
      { entryId: early, start: 0, end: 53 },
      { entryId: late, start: 0, end: 46 },
    ]
    const text = kiln[lang][3]
    expect(grade(compact, [{ text, passages }])).toMatchObject({ supported: 1, broken: 0 })
    expect(grade(compact, [{ text, passages: [before, after] }])).toMatchObject({
      unsupported: 1,
      broken: 0,
    })
  })

  it('checks the entire reference list after the first heading', () => {
    const heading = lang === 'ar' ? 'المقاطع اللي راجعتها' : 'Passages checked'
    const suffix = `\n\n${heading}\ninvalid`
    const repeated = score(library, kiln, lang, { trace, answer: compact + suffix })
    expect(repeated).toMatchObject({ broken: 3, citations: 5 })
    expect(grade(answer + suffix)).toMatchObject({ unsupported: 1, broken: 4, citations: 5 })
  })

  it('scores the exact passages attached to each point', () => {
    const valid = { all: 1, broken: 0, citations: 2, offKey: 0 }
    const wrong = { ...valid, supported: 0, unsupported: 1 }
    expect(grade(answer)).toMatchObject({ ...valid, supported: 1, unsupported: 0 })
    expect(grade(pair(morning, [night]))).toMatchObject(wrong)
    expect(grade(pair(source(fare), [morning]))).toMatchObject({ ...wrong, offKey: 1 })
    const other = source(early, 'The kiln cooled overnight.')
    expect(grade(pair(other, [morning]))).toMatchObject(wrong)
    expect(grade(pair(night, [morning], first))).toMatchObject(wrong)
  })

  it('counts a reused reference once but requires it on every point that needs it', () => {
    const comparison = kiln[lang][3]
    const expected = [points[0]!, { text: comparison, passages: [before, after] }]
    const compare = (...sources: (typeof night)[]) =>
      grade(pair(night, sources, comparison), expected)
    expect(compare(morning, night)).toMatchObject({ supported: 1, broken: 0, citations: 2 })
    expect(compare(morning)).toMatchObject({ unsupported: 1, broken: 0, citations: 2 })
  })

  it('reports missing links and out-of-bounds Unicode ranges as broken', () => {
    const broken = { unsupported: 1, citations: 2, broken: 1 }
    const unmarked = answer.replace(/ \[\p{N}+\]/u, '')
    expect(grade(unmarked)).toMatchObject(broken)
    const extra = pair(night, [morning, source(fare)])
      .split('\n')
      .at(-1)!
    expect(grade(answer + '\n' + extra)).toMatchObject({ ...broken, citations: 3 })
    const missing = answer.slice(0, answer.lastIndexOf('\n'))
    expect(grade(missing)).toMatchObject({ ...broken, citations: 1 })
    expect(grade(answer.replace('[27, 53)', '[27, 54)'))).toMatchObject(broken)
  })
})
