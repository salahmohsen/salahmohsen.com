import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { Citations } from './citations'
import { inference } from './dialogue'
import { selectResume } from './resume'
import { turnTime } from './time'

const english = [
  ['Where are we?', 'At the island museum.'],
  [
    'Could a silent bell be the signal for the boats to wait?',
    'Silence could be deliberate, or the rope might have snapped.',
  ],
  ['Which room has the model?', 'The east room.'],
  ['Where is the map?', 'By the door.'],
  [
    'Correction. That was the apprentice’s guess, and the keeper denied it.',
    'The speakers disagree. The guess is unconfirmed.',
  ],
  ['Is the west wing open?', 'It opens on Friday.'],
  ['What is on the programme?', 'A lantern show.'],
  ['Where do we meet?', 'In the courtyard.'],
  ['Only the night shift counts now.', 'Leave the morning out.'],
] as const

const arabic = [
  ['إحنا فين؟', 'في متحف الجزيرة.'],
  ['ممكن سكوت الجرس يبقى إشارة للمراكب إنها تستنى؟', 'ممكن يكون مقصود، وممكن الحبل اتقطع.'],
  ['المجسّم في أنهي أوضة؟', 'في الأوضة الشرقية.'],
  ['الخريطة فين؟', 'جنب الباب.'],
  ['تصحيح، ده كان تخمين الصبي، والحارس نفاه.', 'الاتنين مختلفين والتخمين مش مؤكّد.'],
  ['الجناح الغربي مفتوح؟', 'بيفتح الجمعة.'],
  ['إيه في البرنامج؟', 'عرض فوانيس.'],
  ['نتقابل فين؟', 'في الحوش.'],
  ['خلّينا في الوردية اللي بالليل بس.', 'نسيب الصبح برّه.'],
] as const

function fixture(lines: readonly (readonly [string, string])[], question: string) {
  const origin = {
    owner: 12,
    environment: 'dashboard',
    mode: 'new',
    version: 'reading-a',
    boundary: randomUUID(),
  } as const
  const continuation = randomUUID()
  const current = {
    ...origin,
    continuation,
    scope: 'writing' as const,
    expires: Date.now() + 60000,
  }
  const exchanges = lines.map(([prompt, answer]) => ({
    ...origin,
    id: randomUUID(),
    question: prompt,
    answer,
  }))
  const history = { continuation, exchanges }
  const turn = { boundary: origin.boundary, continuation, question }
  const pick = (...positions: number[]) => ({
    ...turn,
    ids: positions.map((position) => exchanges[position - 1]!.id),
  })
  return { current, history, turn, pick, exchanges }
}

const refused = { kind: 'refused' }
const cases = [
  ['English', english, 'Check the log. What can we still say about the first idea?'],
  ['Egyptian Arabic', arabic, 'راجع الدفتر. لسه نقدر نقول إيه عن الفكرة الأولى؟'],
] as const

it.each(cases)(
  '%s needs a choice and preserves both sides of exactly the chosen exchanges',
  (_, lines, question) => {
    const { current, history, turn, pick, exchanges } = fixture(lines, question)
    const choose = (...positions: number[]) => selectResume(current, history, pick(...positions))
    const expected = (...positions: number[]) => ({
      kind: 'explicit',
      messages: positions.flatMap((position) => {
        const [prompt, answer] = lines[position - 1]!
        return [
          { role: 'user', text: prompt },
          { role: 'assistant', text: answer },
        ]
      }),
    })
    expect(selectResume(current, history, turn)).toEqual({
      kind: 'choice',
      ids: exchanges.map((pair) => pair.id),
    })
    expect(choose(9, 2, 5)).toEqual(expected(2, 5, 9))
    expect(choose(2, 8, 9)).toEqual(expected(2, 8, 9))
    expect(choose(7, 8, 9)).toEqual(expected(7, 8, 9))
    expect(choose(2)).toEqual(expected(2))

    const shifted = [2, 1, 5, 3, 4, 6, 9, 7, 8].map((position) => lines[position - 1]!)
    const moved = fixture(shifted, question)
    expect(selectResume(moved.current, moved.history, moved.pick(3, 7, 1))).toEqual(
      expected(2, 5, 9),
    )
    expect(selectResume(moved.current, moved.history, moved.turn)).toEqual({
      kind: 'choice',
      ids: moved.exchanges.map((pair) => pair.id),
    })
  },
)

it.each(cases)(
  '%s selects only a sole candidate automatically and never fills a missing selection',
  (_, lines, question) => {
    const { current, history, turn, pick, exchanges } = fixture(lines, question)
    const one = { ...history, exchanges: [exchanges[8]!] }
    expect(selectResume(current, one, turn)).toEqual({
      kind: 'automatic',
      messages: [
        { role: 'user', text: lines[8][0] },
        { role: 'assistant', text: lines[8][1] },
      ],
    })
    expect(selectResume(current, one, pick(2, 5, 9))).toEqual(refused)
    expect(selectResume(current, { ...history, exchanges: [] }, turn)).toEqual(refused)
    const tail = { ...history, exchanges: exchanges.slice(-3) }
    expect(selectResume(current, tail, turn)).toEqual({ kind: 'choice', ids: pick(7, 8, 9).ids })
    expect(selectResume(current, tail, pick(2, 5, 9))).toEqual(refused)
  },
)

it.each(cases)(
  '%s withholds withdrawn material and downstream replies even outside the selection',
  (_, lines, question) => {
    const { current, history, turn, pick, exchanges } = fixture(lines, question)
    const withdrawn = {
      ...history,
      exchanges: exchanges.map((pair, index) => (index === 4 ? null : pair)),
    }
    for (const request of [turn, pick(2, 5, 9), pick(2, 8, 9), pick(9)])
      expect(selectResume(current, withdrawn, request)).toEqual(refused)
    expect(selectResume(null, history, turn)).toEqual(refused)
    expect(selectResume({ ...current, version: 'reading-b' }, history, pick(2))).toEqual(refused)
  },
)

it.each(cases)(
  '%s rejects stale requests, switches and Incognito in either direction',
  (_, lines, question) => {
    const { current, history, turn, pick, exchanges } = fixture(lines, question)
    const switched = randomUUID()
    const next = randomUUID()
    for (const request of [turn, pick(2, 5, 9)]) {
      const renewed = { ...current, continuation: next }
      expect(selectResume(renewed, history, { ...request, continuation: next })).toEqual(refused)
      expect(selectResume(renewed, { ...history, continuation: next }, request)).toEqual(refused)
      for (const changed of [
        { boundary: switched },
        { continuation: next },
        { mode: 'incognito' as const },
        { owner: 13 },
        { expires: Date.now() },
        { environment: 'telegram' as const },
      ])
        expect(selectResume({ ...current, ...changed }, history, request)).toEqual(refused)
      expect(selectResume(current, { ...history, continuation: next }, request)).toEqual(refused)
      expect(selectResume(current, history, { ...request, boundary: switched })).toEqual(refused)
      expect(selectResume(current, history, { ...request, continuation: next })).toEqual(refused)
      for (const changed of [
        { owner: 13 },
        { boundary: switched },
        { mode: 'incognito' as const },
        { version: 'other' },
      ]) {
        const mixed = [{ ...exchanges[0]!, ...changed }, ...exchanges.slice(1)]
        expect(selectResume(current, { ...history, exchanges: mixed }, request)).toEqual(refused)
      }
    }
  },
)

it('rejects invalid choices, duplicate server IDs and client-supplied history', () => {
  const { current, history, turn, pick, exchanges } = fixture(english, 'What changed?')
  for (const request of [
    pick(),
    pick(2, 2),
    pick(2, 5, 8, 9),
    { ...turn, ids: [randomUUID()] },
    { ...turn, exchanges },
    { ...turn, question: '/new' },
    { ...turn, question: 'x'.repeat(24001) },
  ])
    expect(selectResume(current, history, request)).toEqual(refused)
  expect(
    selectResume(current, { ...history, exchanges: [...exchanges, exchanges[0]!] }, turn),
  ).toEqual(refused)
})

it('keeps maximum multibyte dashboard pairs intact and refuses overlong or partial pairs', () => {
  const prompt = 'س'.repeat(24000)
  const answer = 'س'.repeat(12000)
  const { current, history, pick, exchanges } = fixture(
    Array.from({ length: 3 }, () => [prompt, answer] as const),
    prompt,
  )
  const result = selectResume(current, history, pick(1, 2, 3))
  expect(result).toEqual({
    kind: 'explicit',
    messages: Array(3)
      .fill([
        { role: 'user', text: prompt },
        { role: 'assistant', text: answer },
      ])
      .flat(),
  })
  for (const changed of [{ answer: answer + '!' }, { answer: '' }, { question: prompt + '?' }]) {
    const incomplete = [{ ...exchanges[0]!, ...changed }, ...exchanges.slice(1)]
    expect(selectResume(current, { ...history, exchanges: incomplete }, pick(1, 2, 3))).toEqual(
      refused,
    )
  }
})

it('keeps fifteen Arabic reads and a full paste intact on the final Telegram step', () => {
  const paste = 'المتحف '.repeat(3500).slice(0, 24000)
  const messages = Array.from({ length: 3 }, () => [
    { role: 'user' as const, text: paste },
    { role: 'assistant' as const, text: 'المراكب '.repeat(4000) },
  ]).flat()
  messages.push({ role: 'user', text: paste })
  const steps = Array.from({ length: 15 }, (_, index) => ({
    call: randomUUID(),
    name: 'reread_original',
    input: { entryId: index + 1, offset: 0 },
    result: { handle: randomUUID(), passage: 'الجزيرة '.repeat(500), nextOffset: null },
  }))
  const frame = inference(messages, steps, 'writing', {
    time: turnTime(Date.now()),
    limits: new Citations(true).limits,
  })
  expect(Buffer.byteLength(JSON.stringify(frame))).toBeGreaterThan(450000)
  expect(frame).toMatchObject({ final: true, tools: [], messages, steps })
})

it('counts the full UTF-8 frame including fresh steps at 900000 bytes and one byte over', () => {
  const time = turnTime(Date.UTC(2026, 0, 6))
  const frame = (result: string) =>
    inference(
      [{ role: 'user', text: 'راجع الدفتر' }],
      [{ call: 'a', name: 'browse_originals', input: {}, result }],
      'writing',
      { time },
    )
  const remaining = 900000 - Buffer.byteLength(JSON.stringify(frame('')))
  const padding = 'س'.repeat(Math.floor(remaining / 2)) + 'x'.repeat(remaining % 2)
  expect(Buffer.byteLength(JSON.stringify(frame(padding)))).toBe(900000)
  expect(() => frame(padding + 'x')).toThrow('limit')
})
