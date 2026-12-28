import { randomUUID } from 'node:crypto'
import { WebActions } from './web'
import { expect, it } from 'vitest'
import { evidence } from '../../model/conversation'
import { rereadOriginal } from '../access/read'
import { Citations } from './citations'
import { garden, openedGarden, reading } from './citations.test-utils'

const telegram = new Citations(true)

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
  ).toThrow(expect.objectContaining({ reason: 'draft_schema', detail: 'too_many_originals' }))
})

it.each([
  '2026-2031',
  '80%',
  '7:30',
  '3.14',
  '2020-01-31',
  '(٨٠٪).',
  '٢٠٢٠-٠١-٣١',
  '٧:٣٠',
  '١–٢',
  '80,5%',
])('keeps standalone numeric formats in %s', (text) => {
  expect(reading()(text).answer).toContain(text)
})

it.each([
  ['## Context\n\nSee E12.', 'locator_explicit_ref'],
  ['## Context\n\nSources: invented', 'locator_colon_label'],
  ['80c26cf0-5ecb-4815-9223-223a2a601b91', 'locator_explicit_ref'],
  ['A\u202e', 'markup_bidi'],
  ...'Entries Diaries Notes Citations Passages References Originals Bibliographies Footnotes مصادر مراجع هوامش حواشي مداخل مقاطع حاشية'
    .split(' ')
    .map((label) => [label + ': invented', 'locator_colon_label']),
])('withholds ungrounded Telegram text for %s', (text, detail) => {
  expect(() => telegram.release(text, new Map(), false, 'Garden?')).toThrow(
    expect.objectContaining({ detail }),
  )
})

it('allows ordinary counts, clocks, headings and emoji without reading tools', () => {
  const reply = (text: string) => telegram.release(text, new Map(), false, 'Garden?').answer
  const body = 'Context\n\nWater and shade\n\nCheck the soil at 7:30.'
  expect(reply('## ' + body)).toBe(body)
  for (const text of ['Yes, we can start with 2018 and pick 3 themes.', '🌧'.repeat(6000)])
    expect(reply(text)).toBe(text)
})

it('rechecks the entire opened passage even if its anchor still matches', () => {
  expect(() => reading()('A possible loss.', 'Nothing sprouted before the storm.')).toThrow(
    expect.objectContaining({ reason: 'passage_changed', detail: 'passage_changed' }),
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
  ...'Sources Bibliography Footnote reread_original entryId'.split(' ').map((t) => '## ' + t),
  '## My diary',
  '### Selected bibliographies',
  '## S\u043eurces',
  ...'المراجع مراجعي الببليوجرافيا الهامش الحاشية الـمـصـادر'.split(' ').map((t) => '## ' + t),
  ...'Footnotes المصادر الببليوغرافيا الهوامش الحواشي'.split(' ').map((t) => '### ' + t),
  '## Water [42]',
  '## Soil\n\nEntry 42',
  '## التربة\n\nتدوينة رقم ٤٢',
  ...['Plot #42', 'search_originals', '> Quote', '{"reading":"draft"}', '### 42', '[42]'].map(
    (t) => '## Water\n\n' + t,
  ),
  '## Water\u202e',
])('withholds the whole Telegram reply for %s', (marker) => {
  const text = '## Shade\n\n' + 'Check the soil. '.repeat(270) + '\n\n' + marker + '\n\nTry mint.'
  expect(() => telegram.release(text, new Map(), false, 'Planting?')).toThrow('Unverified citation')
})

it('counts the Arabic Telegram draft and its rendered references independently', () => {
  const { rows, citations, opened } = openedGarden()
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
  expect(() => release(pad(48001))).toThrow(
    expect.objectContaining({ reason: 'length', detail: 'draft_length' }),
  )
  expect(() => release(draft(text + 'س'))).toThrow(
    expect.objectContaining({ reason: 'length', detail: 'rendered_length' }),
  )
})

it('checks the original size and keeps single-message readers unchanged', () => {
  const text = '## Planting\n\nTry mint.'
  const single = new Citations(false)
  expect(() => single.release(text, new Map(), false, 'Plants?')).toThrow('Unverified citation')
  expect(() => telegram.release(text.padEnd(32769, 'x'), new Map(), false, 'Plants?')).toThrow(
    'length',
  )
})

it('classifies invalid drafts and evidence before release', () => {
  const { rows, citations, opened } = openedGarden()
  const claim = (anchor: string, handle: string = opened.handle, count = 1) => ({
    text: 'Perhaps a loss.',
    sources: Array(count).fill({ handle, anchor }),
  })
  const invalid = (raw: string, detail: string) => {
    expect(() => citations.release(raw, rows, true, 'Garden?')).toThrow(
      expect.objectContaining({ detail }),
    )
  }
  invalid('{', 'json_parse')
  invalid('{}', 'draft_schema')
  invalid('{"external":"Unavailable."}', 'external_unavailable')
  for (const [claims, detail] of [
    [[claim('lost', 'bad')], 'handle_schema'],
    [[claim('lost', randomUUID())], 'handle_not_opened'],
    [[claim('')], 'anchor_schema'],
    [[claim('lost')], 'anchor_not_found'],
    [[claim('t')], 'anchor_not_unique'],
    [Array(41).fill(claim('lost')), 'too_many_claims'],
    [[claim('lost', opened.handle, 17)], 'too_many_claim_sources'],
    [Array(9).fill(claim('lost', opened.handle, 9)), 'too_many_source_pairs'],
  ] as const)
    invalid(JSON.stringify({ claims }), detail)
})

it('checks unmasked excerpts and pasted addresses in external and archive text', async () => {
  const url = 'https://x.com/example/status/123'
  const web = new WebActions({ readPastedUrl: async () => ({ content: 'Weather reports.' }) })
  await web.handle(JSON.stringify({ read_pasted_url: url }), false)
  web.messages(1000)
  const { rows, citations, opened } = openedGarden(web, 'Original text from ' + url)
  const release = (draft: unknown) => citations.release(JSON.stringify(draft), rows, true, url)
  const external = 'Read X.com or ' + url
  expect(release({ external }).answer).toContain(external)
  const text = 'Original text from ' + url
  expect(() => release({ external: text })).toThrow(
    expect.objectContaining({ detail: 'external_copied' }),
  )
  const sources = [{ handle: opened.handle, anchor: url }]
  expect(() => release({ claims: [{ text: external, sources }] })).toThrow(
    expect.objectContaining({ detail: 'source_copied' }),
  )
})
