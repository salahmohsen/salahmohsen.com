import { expect, it } from 'vitest'
import { Citations } from './citations'
import { extractPasted } from './citations-prose'
import { openedGarden, reading } from './citations.test-utils'
import { WebActions } from './web'

it.each([
  'السبب: تغيير يومي',
  'السبب: عادة يومية',
  'السبب: فيه ملاحظة مهمة.',
  'First: the source matters.',
  'Data: trends',
  'I would try this: keep a note of the timing.',
  'The source is clear. Next: try 3 pots.',
  'A footnote (in the margin) caught my eye.',
  'At 7:30',
  'Check the soil at 7:30.',
  'Around 3.14…',
  'From 2026-2031. A 5-year plan. Try 3-5 pots.',
  '١٢سنة',
  'About 80%. حوالي ٨٠٪.',
  '(مثلاً)',
  'At 7:30 or 23:59:01. الساعة ١٤:٤٥.',
  'Around 3.14.',
  'V2',
  'It happened on 2020-01-31.',
  'فكرة "التحول" واضحة.',
  'الحقل "الصغير" جاف.',
  'It feels like a "reset" phase.',
  'This is a source. 3 points follow.',
  'تغيير يومي، 3 مرات.',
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

const wiki = 'https://en.wikipedia.org/wiki/Foo_(bar)'
const safe = 'https://x.com/safe/'
const url = 'https://x.com/example/status/123'
it.each([
  [url, url],
  [url, url + '.'],
  [url, '"' + url + '".'],
  ['"' + url + '"', url],
  ['x.com', '"x.com".'],
  ['"' + safe + '"', '"' + safe + '".'],
  ['https://example.com/search?tag[]=garden', 'https://example.com/search?tag[]=garden'],
  [wiki, wiki],
  ['(' + wiki + ').', wiki],
  [safe, '(' + safe + ').'],
  ['(https://x.com/a)', 'https://x.com/a'],
  [url, 'X.com'],
  ['X.com', 'x.com'],
  ['(x.com)?', 'X.com'],
  ['Check(' + url + ')', 'here(' + url + ').'],
  ['Check (x.com).', '(x.com).'],
  [url + '.', '(' + url + ').'],
  ['https://www.x.com/a', 'x.com'],
  [url + '?q=A#Test', 'HTTPS://X.COM/example/status/123?q=A#Test'],
  [url + ' ' + url + '/more', url + '/more'],
])('allows only pasted references from %s in plain prose', (question, reference) => {
  const text = 'See ' + reference
  expect(reading(question)(text).answer).toContain(text)
})

it.each([
  ['Garden?', 'x.com'],
  [wiki, wiki.slice(0, -1)],
  [safe, safe + '.'],
  [safe, safe + '..'],
  [safe, '"' + safe + '.."'],
  [url, url + '..'],
  ['x.com', url],
  ...['evil.x.com', 'x.com.evil.com', 'x.com/path', 'me@x.com', 'prefix' + url].map((ref) => [
    url,
    ref,
  ]),
  ...['/extra', '?q=1', '#fragment', '٢'].map((suffix) => [url, url + suffix]),
  [url, url.slice(0, -3) + '999'],
  [url, url.replace('example', 'Example')],
  [url + '?q=A', url + '?q=a'],
  [url + '/other.test', 'other.test'],
  [url + '?x=other.test', 'other.test'],
  ['foo@x.com', 'x.com'],
  ['bad..x.com', 'x.com'],
  ['http:///x.com', 'x.com'],
])('rejects an unpasted or altered address in %s (%s)', (question, ref) => {
  expect(() => reading(question)('See ' + ref)).toThrow('Unverified citation')
})

const rejected = {
  locator_reserved_name: ['writtenAt', 'entryId12', 'writtenAt2026', 'occurredAt2025-02-01'],
  locator_explicit_ref: [
    'E(12)',
    'E (12)',
    'E(١٢)',
    'See footnote (12).',
    'References no. (12)',
    'Sources number (12)',
    'مصادر رقم (١٢)',
    'راجع هامش (١٢)',
    'Footnotes 7:30',
    'راجع هامش ٧:٣٠',
    'entry 7:30',
    'E#١٢',
    'See E\u200b12.',
    'note no. fake',
  ],
  locator_colon_label: [
    'Source: fake',
    'Sources cited: invented',
    'My note about planting: timing',
    'The references here: invented',
    'المصادر المعتمدة: سبعة',
    'هذه المصادر هنا: شيء',
    'My diary yesterday: invented',
    'تمام. هذه المصادر هنا: شيء',
  ],
  url_scheme: ['data:text/html,hi', 'file:///tmp', '//host'],
  url_domain: [
    'See bad.example',
    'Read 127.0.0.1',
    'Read 127.0.0.1.',
    'Read 127.0.0.1…',
    'Read 127.0.0.1...، please.',
  ],
  markup_syntax: [
    '[x](' + url + ')',
    '[label](https://example.com/search?tag[]=garden)',
    '<' + url + '>',
    JSON.stringify({ url }),
    '> quote',
  ],
  markup_quote: ['They said "yes".', 'كتبت «واضح».', 'It was: "here".'],
  markup_bidi: ['A\u202e'],
  markup_script: ['S\u043eurces'],
  markup_colon_spacing: [
    'First:\u200b test',
    'First： test',
    'At 24:00',
    'At 7:\u200b30',
    'At 7：30',
    'At 7﹕30',
    'At 7︓30',
    'First﹕ test',
  ],
  markup_chars: ['One\nTwo', '123', '42', '(42).', '...', '((80%))', '7:30.5'],
  source_copied: ['before the storm'],
}
for (const [detail, cases] of Object.entries(rejected))
  it.each(cases)('rejects %s as ' + detail, (text) => {
    expect(() => reading(url)(text)).toThrow(expect.objectContaining({ detail }))
  })

async function webReading() {
  const web = new WebActions({ searchWeb: async () => ({ content: 'Weather reports.' }) })
  await web.handle(JSON.stringify({ search_web: 'weather' }), false)
  web.messages(1000)
  const { rows, citations, opened } = openedGarden(
    web,
    'A storm arrived. The bicycle was hidden inside a blue garden shed until the water receded. It was dry.',
  )
  const sources = [{ handle: opened.handle, anchor: 'A storm arrived' }]
  const release = (draft: unknown) =>
    citations.release(JSON.stringify(draft), rows, true, 'Weather?').answer
  return {
    claim: (text: string) => release({ claims: [{ text, sources }] }),
    external: (external: string) => release({ external }),
  }
}

it.each([
  'You wrote, “no”.',
  'You wrote yesterday, “I will return.”',
  'They said quietly "yes".',
  'قال، «نعم».',
  'قلت «لا».',
  '“no”, you wrote.',
  '«واضح»، كتبت.',
  ...'قالوا قالت تقول يقول تكتب يكتب'.split(' ').map((verb) => verb + ' «لا».'),
])('blocks attributed speech in either kind of prose for %s', async (text) => {
  const { claim, external } = await webReading()
  for (const release of [claim, external])
    expect(() => release(text)).toThrow(expect.objectContaining({ detail: 'markup_quote' }))
})

it.each(['فكرة "التحول" واضحة.', 'It feels like a "reset" phase.', 'The bike was stored indoors.'])(
  'allows ordinary language in both fields for %s',
  async (text) => {
    const { claim, external } = await webReading()
    expect(claim(text)).toContain(text)
    expect(external(text)).toContain(text)
  },
)

it.each([
  'In short, The bicycle was hidden inside a blue garden shed until the water receded.',
  'In short, bicycle was hidden inside a blue garden shed indeed.',
])('detects a copied span inside a longer answer %#', async (text) => {
  const { claim, external } = await webReading()
  expect(() => claim(text)).toThrow(expect.objectContaining({ detail: 'source_copied' }))
  expect(() => external(text)).toThrow(expect.objectContaining({ detail: 'external_copied' }))
})

it('keeps literal html allowed in plain replies while rejecting it in claims', () => {
  const html = '<a href="https://example.invalid/">Read</a>'
  const plain = 'Passages checked\nTry 3 themes on 2026-01-15. Source material might help. ' + html
  expect(new Citations(false).release(plain, new Map(), false, 'Themes?').answer).toBe(plain)
  for (const text of [html, '<' + url + '>'])
    expect(() => reading(url)(text)).toThrow(expect.objectContaining({ detail: 'markup_syntax' }))
})

it('scans long dotted input linearly in extractPasted', () => {
  const start = performance.now()
  expect(extractPasted('a' + '.'.repeat(20000) + '/')).toEqual({ urls: [], hosts: new Set() })
  expect(performance.now() - start).toBeLessThan(100)
})
