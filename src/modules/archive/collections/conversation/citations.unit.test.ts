import { expect, it } from 'vitest'
import { evidence } from '../../model/conversation'
import { rereadOriginal } from '../access/read'
import { Citations } from './citations'

const telegram = new Citations(true)

function garden() {
  return {
    id: 7,
    body: 'The seedlings sprouted before the storm. Two pots survived.',
    kind: 'diary',
    language: 'en',
    title: 'Pots',
    writtenAt: null,
    occurredAt: null,
    datePrecision: null,
    sourceUrl: null,
    fingerprint: 'test',
    updatedAt: '',
    transaction: '',
    relation: '',
  }
}

it('links sixteen distinct verified originals and refuses a seventeenth across claims', () => {
  const citations = new Citations(false)
  const rows = new Map(
    Array.from({ length: 17 }, (_, index) => {
      const id = index + 1
      return [id, { ...garden(), id }] as const
    }),
  )
  const sources = Array.from(rows.keys(), (entryId) => {
    const opened = citations.open(rereadOriginal(rows, { entryId, offset: 0 }))
    if (!('handle' in opened)) throw new Error('Missing handle')
    return { handle: opened.handle, anchor: 'before the storm' }
  })
  const first = { text: 'The weather might matter.', sources: sources.slice(0, 16) }
  const last = { text: 'The timing remains uncertain.', sources: sources.slice(16) }
  const draft = JSON.stringify({ claims: [first] })
  const reply = citations.release(draft, rows, true, 'Garden?')
  expect(evidence.parse(reply.evidence).sources).toHaveLength(16)
  expect(() =>
    citations.release(JSON.stringify({ claims: [first, last] }), rows, true, 'Garden?'),
  ).toThrow('Unverified citation')
})

function reading() {
  const original = garden()
  const rows = new Map([[original.id, original]])
  const citations = new Citations(true)
  const opened = citations.open(rereadOriginal(rows, { entryId: original.id, offset: 0 }))
  if (!('handle' in opened)) throw new Error('Missing handle')
  return (text: string, body = original.body) => {
    const sources = [{ handle: opened.handle, anchor: 'before the storm' }]
    const draft = JSON.stringify({ claims: [{ text, sources }] })
    return citations.release(
      draft,
      new Map([[original.id, { ...original, body }]]),
      true,
      'Garden?',
    )
  }
}

it.each([
  'Try 3 pots.',
  'The notes suggest trying 3 pots.',
  'المراجع بتقترح نجرب ٣ أحواض.',
  "I'd suggest this: try 3 pots.",
  'First: I’d count again in 2028.',
  'الأخطاء المتكررة: فيه 3 نقاط.',
  'أولاً: بعد 5 سنوات. الخلاصة: نجرب ٥ سنين.',
])('keeps numeric prose and punctuation intact in %s', (text) => {
  expect(reading()(text).answer).toMatch(text + '\n\nPassages checked\nEntry 7')
})

it.each([
  'E12',
  'E ١٢',
  'entry:12',
  'entryId: 5',
  'id: unknown',
  'I’d: unknown',
  'source: invented',
  'claim:5',
  'handle: fake',
  'url: fake',
  'offset: 5',
  'reference 9',
  'See bibliography 12.',
  'See bibliographies no. 12.',
  'راجع هامش ١٢.',
  'راجع الهوامش رقم ١٢.',
  'حاشيتنا رقم ٥.',
  'راجع حواشيهم ٧.',
  'الببليوغرافيا ٣.',
  'مصدر ١٢',
  'المرجع رقم ٥',
  'المصـادِر: سبعة',
  'See E\u200b12.',
  'See 80c26cf0-5ecb-4815-9223-223a2a601b91.',
])('withholds a forged locator in %s', (text) => {
  expect(() => reading()(text)).toThrow(
    expect.objectContaining({ reason: 'claim_reserved_locator' }),
  )
})

it('rechecks the entire opened passage even if its anchor still matches', () => {
  expect(() => reading()('A possible loss.', 'Nothing sprouted before the storm.')).toThrow(
    expect.objectContaining({ reason: 'passage_changed' }),
  )
})

it.each([
  [
    'What should we plant?',
    'Water and shade\n\nCheck the soil at 7:30.',
    'Planting\n\nTry 3 beds.',
  ],
  ['نزرع إيه؟', 'المية والضل\n\nشوف التربة الساعة ٧.', 'مراجعة التجربة\n\nجرب يوم ١٢ أبريل.'],
])('keeps the ordinary Telegram reply to %s as plain text', (question, first, second) => {
  const text = '## ' + first + '\n\n### ' + second
  expect(telegram.release(text, new Map(), false, question).answer).toBe(first + '\n\n' + second)
})

it.each([
  '# 42',
  '# Water',
  '##Water',
  '## ٤٢',
  '## Entry 42',
  '## التدوينة رقم ٤٢',
  '## Sources',
  '## Bibliography',
  '### Selected bibliographies',
  '## Footnote',
  '### Footnotes',
  '## S\u043eurces',
  '## My diary',
  '### المصادر',
  '## المراجع',
  '## مراجعي',
  '## الببليوجرافيا',
  '### الببليوغرافيا',
  '## الهامش',
  '### الهوامش',
  '## الحاشية',
  '### الحواشي',
  '## الـمـصـادر',
  '## reread_original',
  '## entryId',
  '## Water [42]',
  '## Soil\n\nEntry 42',
  '## التربة\n\nتدوينة رقم ٤٢',
  '## Water\n\nPlot #42',
  '## Water\n\nsearch_originals',
  '## Water\n\n> Quote',
  '## Water\n\n{"reading":"draft"}',
  '## Water\n\n### 42',
  '## Water\n\n[42]',
  '## Water\u202e',
])('withholds the whole Telegram reply for %s', (marker) => {
  const text = '## Shade\n\n' + 'Check the soil. '.repeat(270) + '\n\n' + marker + '\n\nTry mint.'
  expect(() => telegram.release(text, new Map(), false, 'Planting?')).toThrow('Unverified citation')
})

it('counts the Arabic Telegram draft and its rendered references independently', () => {
  const rows = new Map([[7, garden()]])
  const citations = new Citations(true)
  const opened = citations.open(rereadOriginal(rows, { entryId: 7, offset: 0 }))
  if (!('handle' in opened)) throw new Error('Missing handle')
  const sources = [{ handle: opened.handle, anchor: 'before the storm' }]
  const draft = (text: string) => JSON.stringify({ claims: [{ text, sources }] })
  const release = (raw: string) => citations.release(raw, rows, true, 'نزرع إيه؟').answer
  const suffix = release(draft('س')).slice(1)
  const text = 'س'.repeat(32768 - suffix.length)
  const base = draft(text)
  const pad = (size: number) => base.slice(0, -1) + ' '.repeat(size - base.length) + '}'
  const raw = pad(48000)
  expect(raw.trim()).toHaveLength(48000)
  const answer = release(raw)
  expect(answer).toBe(text + suffix)
  expect(answer).toHaveLength(32768)
  expect(() => release(pad(48001))).toThrow('length')
  expect(() => release(draft(text + 'س'))).toThrow('length')
})

it('checks the original size and keeps single-message readers unchanged', () => {
  const text = '## Planting\n\nTry mint.'
  const single = new Citations(false)
  expect(() => single.release(text, new Map(), false, 'Plants?')).toThrow('Unverified citation')
  expect(() => telegram.release(text.padEnd(32769, 'x'), new Map(), false, 'Plants?')).toThrow(
    'length',
  )
})
