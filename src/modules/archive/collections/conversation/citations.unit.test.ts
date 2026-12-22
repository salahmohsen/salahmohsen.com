import { expect, it } from 'vitest'
import { Citations } from './citations'

const telegram = new Citations(true)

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

it('checks the original size and keeps single-message readers unchanged', () => {
  const text = '## Planting\n\nTry mint.'
  const single = new Citations(false)
  expect(() => single.release(text, new Map(), false, 'Plants?')).toThrow('Unverified citation')
  expect(() => telegram.release(text.padEnd(32769, 'x'), new Map(), false, 'Plants?')).toThrow(
    'length',
  )
})
