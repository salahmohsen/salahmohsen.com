import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { handleEndpoints } from 'payload'
import { afterAll, beforeAll, expect, it, onTestFinished, vi } from 'vitest'
import { revoke } from '@/modules/archive/collections/access/permits'
import { conversationEndpoints } from '@/modules/archive/collections/conversation/endpoints'
import { BrokerError } from '@/modules/archive/collections/conversation/failure'
import type { Broker } from '@/modules/archive/collections/conversation/broker'
import { conversationPath, type Environment } from '@/modules/archive/model/conversation'
import { deferred, finishTurn } from '../conversation.test-utils'
import { captureEvents } from '../evlog.test-utils'
import { archiveMcp } from '../archive-mcp.test-utils'

const archive = archiveMcp({ scopedReader: true })
const origin = process.env.SERVER_URL ?? 'http://localhost'
const credentials = { email: randomUUID() + '@example.com', password: randomUUID() }
let owner: number
let cookie: string
let instance = randomUUID()
const turn = randomUUID()
let telegram = '747474'
let telegramContinuation: string | undefined
let connected = true
let dedicated = false
let infer: Broker['infer'] = async () => ({ answer: 'Synthetic' })
const pin = () => [owner, archive.agentId, '747474'].join(':')
const switches = new Map<string, () => Promise<'new' | 'incognito'>>()
let inspectDashboard: (() => Promise<void>) | undefined
const broker: Broker = {
  async inspect(admission) {
    const reset = admission.turn && switches.get(admission.turn)
    if (!connected || (admission.turn && admission.turn !== turn && !reset))
      throw new Error('Disconnected')
    const { environment } = admission
    if (environment === 'dashboard') await inspectDashboard?.()
    const binding =
      environment === 'dashboard' ? 'desk' : [owner, archive.agentId, telegram, '12345'].join(':')
    if (reset)
      return { ...admission, owner, binding, instance, multipart: true, reset: await reset() }
    const continuation = environment === 'telegram' ? telegramContinuation : undefined
    const features =
      dedicated && admission.turn ? { multipart: true as const, sourceLinks: true as const } : {}
    return {
      ...admission,
      ...features,
      owner,
      binding,
      instance,
      question: 'Synthetic',
      continuation,
    }
  },
  infer: (...args) => infer(...args),
}
const login = async () =>
  archive.sanitized.cookiePrefix +
  '-token=' +
  (await archive.payload.login({ collection: 'users', data: credentials })).token
const request = (
  body: object,
  headers: Record<string, string> = { cookie, origin },
  path = conversationPath,
) =>
  handleEndpoints({
    config: archive.sanitized,
    request: new Request(origin + '/api' + path, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
const post = (body: object, headers?: Record<string, string>, path?: string) =>
  finishTurn(request(body, headers, path), (input) =>
    request('turn' in body ? { ...input, turn: body.turn } : input, headers, path),
  )
const chat = (body: object) =>
  post(
    body,
    { authorization: 'agents API-Key ' + archive.agentKey },
    conversationPath + '/telegram',
  )
const ask = (continuation?: string) =>
  post({ action: 'ask', question: 'What changed?', continuation })
const insufficient = { answer: JSON.stringify({ insufficient: true }) }
const cite = (reading: string, ...sources: { handle: string; anchor: string }[]) => ({
  answer: JSON.stringify({ claims: [{ text: reading, sources }] }),
})
const reread = (entryId: number, offset = 0) => ({
  call: randomUUID(),
  name: 'reread_original',
  input: { entryId, offset },
})
const change = async (
  action: 'disconnect' | 'grant',
  environment: Environment = 'dashboard',
  scope = 'with-diaries',
) => {
  const response = await post({ action, environment, ...(action === 'grant' && { scope }) })
  expect(response.status).toBe(200)
  return response.json()
}

beforeAll(async () => {
  owner = (
    await archive.payload.create({ collection: 'users', data: credentials, overrideAccess: true })
  ).id
  cookie = await login()
  archive.sanitized.endpoints.unshift(...conversationEndpoints(owner, broker, pin()))
})
afterAll(async () => {
  await change('disconnect')
  await change('disconnect', 'telegram')
  await archive.payload.delete({ collection: 'users', id: owner, overrideAccess: true })
})

it('rejects guest, JWT, another user, unbound reader and chat assertions', async () => {
  const grant = { action: 'grant', environment: 'dashboard', scope: 'with-diaries' }
  expect((await post(grant, { origin })).status).toBe(403)
  expect((await post(grant, { origin: 'https://example.invalid', cookie })).status).toBe(403)
  expect((await post(grant, { origin, authorization: 'JWT ' + cookie.split('=')[1] })).status).toBe(
    409,
  )
  const other = { ...credentials, email: randomUUID() + '@example.com' }
  const guest = await archive.payload.create({
    collection: 'users',
    data: other,
    overrideAccess: true,
  })
  const { token } = await archive.payload.login({ collection: 'users', data: other })
  expect(
    (await post(grant, { origin, cookie: archive.sanitized.cookiePrefix + '-token=' + token }))
      .status,
  ).toBe(409)
  await archive.payload.delete({ collection: 'users', id: guest.id, overrideAccess: true })
  expect((await chat({ turn, owner })).status).toBe(403)
  expect((await chat({ turn: randomUUID() })).status).toBe(409)
  expect((await ask()).status).toBe(409)
  expect((await post({ ...grant, environment: 'desktop' })).status).toBe(400)
})

const signature = async () =>
  (
    await archive.payload.db.drizzle.execute(sql`
SELECT (SELECT count(*) FROM entries) originals,(SELECT count(*) FROM _entries_v) versions,
(SELECT count(*) FROM claims) claims,(SELECT count(*) FROM mentions) mentions,
(SELECT count(*) FROM connections) connections,(SELECT count(*) FROM creative_seeds) seeds,
(SELECT count(*) FROM discoveries) discoveries,
(SELECT md5(string_agg(row_to_json(e)::text,',' ORDER BY id)) FROM entries e) bodies,
(SELECT md5(string_agg(row_to_json(v)::text,',' ORDER BY id)) FROM _entries_v v) history`)
  ).rows[0]

it('finds opposite readings, keeps dated evidence distinct and preserves originals and versions', async () => {
  const baseline = await signature()
  const a = await archive.entry('Synthetic orchard. I expected quiet.')
  const b = await archive.entry('I preferred noise in the orchard.', { kind: 'reflection' })
  await archive.entry('Dream orchard.', { kind: 'dream' })
  const before = await signature()
  expect(Number(before?.originals) - Number(baseline?.originals)).toBe(3)
  expect(Number(before?.versions) - Number(baseline?.versions)).toBe(3)
  await change('grant', 'dashboard', 'writing')
  let limited: unknown
  infer = async (_, input) => {
    if (!input.steps.length)
      return { call: 's', name: 'search_originals', input: { term: 'orchard' } }
    limited = input.steps[0]?.result
    return { answer: JSON.stringify(limited) }
  }
  const withheld = await ask()
  expect(limited).toEqual({
    matches: [expect.objectContaining({ entryId: b.id })],
    nextOffset: null,
  })
  expect(withheld.status).toBe(409)
  expect(await withheld.json()).toEqual({ error: 'Unavailable' })
  await change('grant')
  infer = async (_, { steps, tools }) => {
    if (!steps.length) {
      const search = tools.find((t) => t.name === 'search_originals')
      expect(search?.parameters.properties).toHaveProperty('offset')
      return { call: 'page', name: 'search_originals', input: { term: 'orchard', offset: 1 } }
    }
    expect(steps[0]?.result).toMatchObject({ matches: [{ entryId: b.id }], nextOffset: null })
    return insufficient
  }
  expect((await (await ask()).json()).answer).toBe(
    'I couldn’t find enough evidence to answer. Could we narrow the question?',
  )
  infer = async (_, { steps, tools }) => {
    expect(tools.map((t) => t.name)).toEqual([
      'browse_originals',
      'search_originals',
      'reread_original',
    ])
    const entryId = [a.id, b.id][steps.length]
    if (entryId) return reread(entryId)
    expect(JSON.stringify(steps)).toContain('expected quiet')
    expect(JSON.stringify(steps)).toContain('preferred noise')
    const [first, second] = steps.map((step) => (step.result as { handle: string }).handle)
    return cite(
      'It depends on the visit.',
      { handle: first!, anchor: 'expected quiet' },
      { handle: second!, anchor: 'preferred noise' },
    )
  }
  const answer = await (await ask()).json()
  expect(answer.answer).toBe(
    'It depends on the visit.\n\nPassages checked\n' +
      `Entry ${a.id} · passage [21, 35) · recorded writing unknown · context unknown\n` +
      `Entry ${b.id} · passage [2, 17) · recorded writing unknown · context unknown`,
  )
  expect(answer.evidence.sources.map((s: { label: string }) => s.label)).toEqual([
    'Diary ' + a.id,
    'Reflection ' + b.id,
  ])
  const second = await post({ action: 'source', key: answer.evidence.sources[1].key })
  expect(await second.json()).toMatchObject({
    body: 'I preferred noise in the orchard.',
    ranges: [{ start: 2, end: 17 }],
  })
  expect(await signature()).toEqual(before)
  expect(
    JSON.stringify(await archive.payload.kv.get('archive:conversation:' + owner + ':dashboard')),
  ).not.toMatch(/orchard|visit|changed/u)
  await archive.rewrite(a.id, 'Edited.')
  expect((await ask(answer.continuation)).status).toBe(409)
})

it('keeps each account and a joint interpretation tied to their exact passages across groups', async () => {
  const a = await archive.entry('Ari saw a closed door. He left at noon.')
  const b = await archive.entry('Noor found the door open.')
  await change('grant')
  infer = async (_, { steps }) => {
    const entry = [a, b][steps.length]
    if (entry) return reread(entry.id)
    const [ari, noor] = steps.map((step) => (step.result as { handle: string }).handle)
    const shut = { handle: ari, anchor: 'closed door' }
    const open = { handle: noor, anchor: 'door open' }
    return {
      answer: JSON.stringify({
        claims: [
          { text: 'Ari reports it was shut.', sources: [shut] },
          { text: 'Noor describes it as open.', sources: [open] },
          {
            text: 'They might have looked at different times.',
            sources: [open, shut, { handle: ari, anchor: 'left at noon' }],
          },
        ],
      }),
    }
  }
  const { answer, evidence } = await (await ask()).json()
  const intro =
    'Ari reports it was shut. [1]\n\nNoor describes it as open. [2]\n\nThey might have looked at different times. [2] [1] [3]\n\nPassages checked'
  expect(evidence.intro).toBe(intro)
  const dates = 'recorded writing unknown · context unknown'
  expect(answer).toBe(
    [
      intro,
      `[1] Entry ${a.id} · passage [10, 21) · ${dates}`,
      `[2] Entry ${b.id} · passage [15, 24) · ${dates}`,
      `[3] Entry ${a.id} · passage [26, 38) · ${dates}`,
    ].join('\n'),
  )
  expect(evidence.sources).toEqual([
    {
      key: expect.any(String),
      label: `Diary ${a.id} · 2 passages`,
      detail: dates + ' · [1] [10, 21) [3] [26, 38)',
    },
    { key: expect.any(String), label: `Diary ${b.id}`, detail: dates + ' · [2] [15, 24)' },
  ])
  const original = await post({ action: 'source', key: evidence.sources[0].key })
  expect((await original.json()).ranges).toEqual([
    { start: 10, end: 21 },
    { start: 26, end: 38 },
  ])
})

it.each([
  {
    body: 'Under the canvas awning the basil stayed green. Pots by the wall dried out.',
    anchor: 'canvas awning',
    observation: 'The shade seems to have helped.',
    suggestion: 'I would try a small change: move a pot into the shade.',
    comma: ',',
    label: 'I checked these sources: move a pot into the shade.',
    prose: 'I would try this: keep a note of the timing.',
    marked: "Here’s another option: don't move every pot.",
    disguised: "I checked these sour'ces: move a pot into the shade.",
    inline: 'I would try this: entry number seven.',
  },
  {
    body: 'الحبق فضل أخضر تحت التندة. الزرع جنب الحيطة نشف.',
    anchor: 'تحت التندة',
    observation: 'شكل الضل ساعد النبتة.',
    suggestion: 'ممكن تجرب تغيير بسيط: انقل أصيص للضل.',
    comma: '،',
    label: 'أنا راجعت المصادر: انقل أصيص للضل.',
    prose: 'ممكن تستنى يومين كمان: انقل أصيص للضل.',
    marked: 'ممكن تجرّب تغيير بسيط: انقل أصيصًا للضـل.',
    disguised: 'أنا راجعت المصـادِر: انقل أصيص للضل.',
    inline: 'ممكن تجرب تغيير بسيط: التدوينة رقم سبعة.',
  },
])(
  'preserves the verified suggestion "$suggestion" through Telegram approval',
  async ({
    body,
    anchor,
    observation,
    suggestion,
    comma,
    label,
    prose,
    marked,
    disguised,
    inline,
  }) => {
    const entry = await archive.entry(body)
    await change('grant', 'telegram')
    dedicated = true
    onTestFinished(async () => {
      dedicated = false
      await change('disconnect', 'telegram')
    })
    const send = (text: string, evidence?: 'missing' | 'forged' | 'altered') => {
      infer = async (_, { steps }) => {
        if (!steps.length) return reread(entry.id)
        const { handle } = steps[0]!.result as { handle: string }
        const source = { handle, anchor }
        const ref = {
          handle: evidence === 'forged' ? randomUUID() : handle,
          anchor: evidence === 'altered' ? anchor + '!' : anchor,
        }
        return {
          answer: JSON.stringify({
            claims: [
              { text: observation, sources: [source] },
              { text, sources: evidence === 'missing' ? [] : [ref] },
            ],
          }),
        }
      }
      return chat({ turn })
    }
    for (const text of [suggestion.replace(':', comma), suggestion, prose, marked]) {
      const response = await send(text)
      expect(response.status).toBe(200)
      const { answer, continuation, evidence } = await response.json()
      expect(answer).toContain(observation + ' [1]\n\n' + text + ' [1]')
      const start = body.indexOf(anchor)
      expect(evidence.sources[0].detail).toContain(`[1] [${start}, ${start + anchor.length})`)
      expect((await chat({ turn, confirm: continuation })).status).toBe(200)
    }
    for (const invalid of [
      label,
      disguised,
      inline,
      'My note about planting: move a pot into the shade.',
      'I would try this: check note number seven.',
      'I checked this i’d: move a pot into the shade.',
      'أنا راجعت اليوميّات: انقل أصيص للضل.',
      suggestion.replace(': ', ':'),
      suggestion.replace(': ', ':\u200b '),
      suggestion.replace(': ', ':\u00a0'),
      suggestion.replace(':', '：'),
      suggestion.replace(':', ' https:'),
      suggestion.replace(':', ' ht’tps:'),
      suggestion.replace(':', ' h\u0301ttps:'),
      suggestion.replace(': ', ' tg://'),
      suggestion.replace(': ', ' javascript:'),
      suggestion.replace(': ', ': forged.example '),
      suggestion + ' [1]',
    ])
      expect((await send(invalid)).status).toBe(409)
    for (const evidence of ['missing', 'forged', 'altered'] as const)
      expect((await send(suggestion, evidence)).status).toBe(409)
  },
)

it.each(['dashboard', 'telegram'] as const)(
  'withholds all points on %s if one association fails',
  async (host) => {
    const entry = await archive.entry('Shall we meet at the mill?')
    await change('grant', host)
    dedicated = host === 'telegram'
    onTestFinished(async () => {
      dedicated = false
      await change('disconnect', host)
    })
    const send = () => (dedicated ? chat({ turn }) : ask())
    const text = 'A meeting was proposed.'
    const limit = 'The outcome is unclear.'
    let output: (handle: string) => unknown
    infer = async (_, { steps }) => {
      if (!steps.length) return reread(entry.id)
      const { handle } = steps[0]!.result as { handle: string }
      return { answer: JSON.stringify(output(handle)) }
    }
    const source = (handle: string) => ({ handle, anchor: 'meet at the mill' })
    output = (handle) => ({
      claims: [
        { text, sources: [source(handle)] },
        { text: limit, sources: [source(handle)] },
      ],
    })
    const released = await (await send()).json()
    expect(released.answer).toContain(text + ' [1]\n\n' + limit + ' [1]')
    const invalid = [
      () => ({ text: limit }),
      () => ({ text: limit, sources: [] }),
      () => ({ text: limit, sources: [source(randomUUID())] }),
      (handle: string) => ({ text: limit, sources: [{ handle, anchor: 'They met' }] }),
      (handle: string) => ({ text: limit + ' [1]', sources: [source(handle)] }),
      (handle: string) => ({ text: text + '\n\n' + limit, sources: [source(handle)] }),
      (handle: string) => ({ text: 'Shall we meet', sources: [source(handle)] }),
      (handle: string) => ({ text: 'See forged.example', sources: [source(handle)] }),
      (handle: string) => ({ text: limit, sources: Array(17).fill(source(handle)) }),
    ]
    for (const last of invalid) {
      output = (handle) => ({ claims: [{ text, sources: [source(handle)] }, last(handle)] })
      const response = await send()
      expect(response.status).toBe(409)
      expect(await response.json()).toEqual({ error: 'Unavailable' })
    }
    output = (handle) => ({ reading: text, sources: [source(handle)] })
    expect((await send()).status).toBe(409)
    expect((await post({ action: 'source', key: released.evidence.sources[0].key })).status).toBe(
      409,
    )
    if (dedicated) expect((await chat({ turn, confirm: released.continuation })).status).toBe(409)
  },
)

it.each(['dashboard', 'telegram'] as const)(
  'refreshes trusted time only on a new %s turn and rejects replay',
  async (host) => {
    await change('grant', host)
    onTestFinished(async () => {
      await change('disconnect', host)
    })
    const send = async (continuation?: string) => {
      if (host === 'dashboard') return ask(continuation)
      telegramContinuation = continuation
      try {
        return await chat({ turn })
      } finally {
        telegramContinuation = undefined
      }
    }
    const frames: string[] = []
    const start = Date.now()
    infer = async (_, { guide, messages, steps }) => {
      expect(JSON.stringify(messages)).not.toContain('Africa/Cairo')
      frames.push(guide.split('\n')[0]!)
      if (!steps.length) return { call: 'list', name: 'browse_originals', input: {} }
      return insufficient
    }
    const first = await (await send()).json()
    const follow = Date.now()
    expect(first.continuation).toBeDefined()
    expect((await send(first.continuation)).status).toBe(200)
    expect((await send(first.continuation)).status).toBe(409)
    expect(frames).toEqual([frames[0], frames[0], frames[2], frames[2]])
    const instants = frames.map((frame) => {
      expect(frame).toContain('Africa/Cairo')
      return Date.parse(frame.match(/\S+Z\b/u)![0])
    })
    expect(instants[0]).toBeGreaterThanOrEqual(start)
    expect(instants[2]).toBeGreaterThanOrEqual(follow)
    expect(instants[2]).toBeGreaterThan(instants[0]!)
    expect(instants[2]).toBeLessThanOrEqual(Date.now())
  },
)

it('keeps a historical plan separate from a mention and a later report', async () => {
  const plan = await archive.entry('بكرة هنزرع نعناع.', {
    writtenAt: '2025-07-03T21:30:00Z',
    occurredAt: '2019-06-03',
    datePrecision: 'month',
  })
  const mention = await archive.entry('The mint was mentioned again.', { writtenAt: null })
  const report = await archive.entry('زرعنا النعناع فعلًا.', { writtenAt: '2025-07-08' })
  await change('grant')
  const dates = { writtenAt: '2025-07-04', occurredAt: '2019-06', datePrecision: 'month' }
  infer = async (_, { guide, steps }) => {
    expect(guide).toContain('reliable historical anchor')
    expect(guide).toContain('A date passing never confirms a plan')
    if (!steps.length) return { call: 'list', name: 'browse_originals', input: {} }
    expect(steps[0]?.result).toMatchObject({
      items: expect.arrayContaining([expect.objectContaining({ entryId: plan.id, ...dates })]),
    })
    const next = [plan, mention, report][steps.length - 1]
    if (next) return reread(next.id)
    expect(steps[1]?.result).toMatchObject(dates)
    expect(steps[2]?.result).toMatchObject({ writtenAt: null, occurredAt: null })
    const { handle } = steps[3]!.result as { handle: string }
    return cite('التأكيد جه في رواية لاحقة.', { handle, anchor: 'زرعنا النعناع' })
  }
  const response = await post({ action: 'ask', question: 'هل الزرع حصل ولا كان مجرد خطة؟' })
  expect((await response.json()).answer).toContain(
    `تدوينة ${report.id} · المقطع [0, 13) · الكتابة المسجلة 2025-07-08 · السياق غير معروف`,
  )
})

it('distinguishes a later recollection from a dated event before choosing a reread', async () => {
  const occurredAt = '2018-01-01T00:00:00.000Z'
  const writtenAt = '2025-03-11T14:00:00.000Z'
  const recollection = await archive.entry('يمكن الرحلة كانت سنة ٢٠١٨. Ferry trip.', {
    kind: 'reflection',
    occurredAt,
    datePrecision: 'circa',
    writtenAt,
  })
  const crossing = await archive.entry('The ferry trip was calm. الرحلة كانت هادية.', {
    kind: 'note',
    occurredAt: '2021-02-03',
    datePrecision: 'exact',
  })
  await archive.entry('Private ferry trip. الرحلة.')
  await change('grant', 'dashboard', 'writing')
  let pages: unknown[] = []
  infer = async (_, { steps }) => {
    const term = ['الرحلة', 'ferry'][steps.length]
    if (term) return { call: String(steps.length), name: 'search_originals', input: { term } }
    pages = steps.map((step) => step.result)
    return insufficient
  }
  expect((await ask()).status).toBe(200)
  const page = {
    matches: [
      {
        entryId: recollection.id,
        count: 1,
        offsets: [0],
        occurredAt: '2018',
        datePrecision: 'circa',
        writtenAt: '2025-03-11',
      },
      {
        entryId: crossing.id,
        count: 1,
        offsets: [0],
        occurredAt: '2021-02-03',
        datePrecision: 'exact',
        writtenAt: null,
      },
    ],
    nextOffset: null,
  }
  expect(pages).toEqual([page, page])
})

it.each([
  [
    'What could the garden look like in 5 years? Use the record.',
    "First: I'd test 3 plots before expanding in 2031. I can't open the link. Please paste the text.",
  ],
  [
    'تفتكر الحديقة هتبقى عاملة إزاي بعد 5 سنوات؟ عايز دليل من تجربة الزرع. ' +
      'قارن بين اللي حصل في الشمس والضل وفكر في تفسير تاني قبل ما تستنتج. '.repeat(20),
    'الخلاصة: بعد 5 سنوات ممكن الزرع يزيد. أولاً: نجرب ٣ أحواض على ٥ سنين. مش هقدر أفتح الرابط. ابعت النص هنا.',
  ],
])('releases a grounded forecast with a plain link limitation in case %#', async (prompt, text) => {
  const question = prompt + ' https://x.com/example/status/123'
  const entry = await archive.entry('Basil thrived in shade. الحبق كبر في الضل.')
  await change('grant')
  infer = async (_, { steps, messages, guide }) => {
    expect(guide).toContain('You cannot open external URLs')
    expect(guide).toContain('paste the relevant text')
    expect(messages.at(-1)?.text).toBe(question)
    if (!steps.length) return reread(entry.id)
    const { handle } = steps[0]!.result as { handle: string }
    return cite(text, { handle, anchor: 'Basil thrived' })
  }
  const response = await post({ action: 'ask', question })
  expect(response.status).toBe(200)
  const { answer, evidence } = await response.json()
  expect(answer).toContain(text)
  expect(answer).not.toContain('x.com')
  expect(evidence.sources).toHaveLength(1)
})

it.each([
  ['Can we talk about 2018?', 'Yes, we can start with 2018 and pick 3 themes.'],
  ['نرجع لـ ٢٠٢٠؟', 'ماشي، نبدأ من يناير ٢٠٢٠ ولا بعده بـ ٣ شهور؟'],
  ['Can we plan the next 2 weeks?', "Let's start on 2026-01-15 and keep it to 20 minutes."],
])('keeps ordinary conversation without opening the archive for %s', async (question, answer) => {
  await change('grant')
  infer = async (_, { steps, messages }) => {
    expect(steps).toEqual([])
    expect(messages).toEqual([{ role: 'user', text: question }])
    return { answer }
  }
  const response = await post({ action: 'ask', question })
  expect(await response.json()).toEqual({ answer, continuation: expect.any(String) })
})

it.each([
  ['What did the lighthouse note say?', 'Entry #987654, 2020-01-02: “A storm.”'],
  ['أنا كتبت إيه عن الفنار؟', 'في التدوينة رقم ٩٨٧٦٥٤ يوم ٢ يناير ٢٠٢٠ كتبت «عاصفة».'],
])('withholds invented and search-only references for %s', async (question, invented) => {
  const entry = await archive.entry('Lighthouse. الفنار بعيد.')
  await change('grant')
  const send = () => post({ action: 'ask', question })
  infer = async () => ({ answer: invented })
  const statuses = [(await send()).status]
  const drafts = [
    invented,
    'Entry #' + entry.id,
    'التدوينة رقم ' + entry.id,
    cite('Looks clear.', { handle: randomUUID(), anchor: 'الفنار' }).answer,
  ]
  for (const answer of drafts) {
    let searched = false
    infer = async (_, { steps }) => {
      if (!steps.length) return { call: 's', name: 'search_originals', input: { term: 'الفنار' } }
      expect(steps[0]?.result).toMatchObject({
        matches: expect.arrayContaining([expect.objectContaining({ entryId: entry.id })]),
      })
      searched = true
      return { answer }
    }
    const response = await send()
    expect(searched).toBe(true)
    statuses.push(response.status)
  }
  expect(statuses).toEqual([409, 409, 409, 409, 409])
})

it('locates a unique raw Unicode phrase on a later page and retains only the delivered exchange', async () => {
  await archive.payload.db.drizzle.execute(sql`
    INSERT INTO entries (title, kind, body_text)
    SELECT ${archive.tag}, 'note', 'مركب boat' FROM generate_series(1, 120)
  `)
  const entry = await archive.entry('مركب boat 🌧️ قريب من الشط.', {
    occurredAt: '2018-01-01',
    datePrecision: 'circa',
    writtenAt: '2025-03-11',
  })
  await change('grant')
  const question = 'إيه اللي اتغير في حكاية المركب؟'
  let handle = ''
  const reading = 'ممكن المسافة تكون هي اللي اتغيرت.'
  const anchor = 'قريب من الشط'
  infer = async (_, { steps }) => {
    if (!steps.length)
      return { call: 'page', name: 'search_originals', input: { term: 'مركب', offset: 100 } }
    if (steps.length === 1) {
      const { matches } = steps[0]!.result as { matches: { entryId: number }[] }
      expect(matches).toHaveLength(21)
      expect(matches.at(-1)).toMatchObject({ entryId: entry.id })
      expect(JSON.stringify(matches)).not.toContain('handle')
      return reread(entry.id, 5)
    }
    handle = (steps[1]!.result as { handle: string }).handle
    return cite(reading, { handle, anchor })
  }
  const reply = await (await post({ action: 'ask', question })).json()
  expect(reply.answer).toBe(
    reading +
      '\n\nالمقاطع اللي راجعتها\n' +
      `تدوينة ${entry.id} · المقطع [13, 25) · الكتابة المسجلة 2025-03-11 · السياق ≈ 2018`,
  )
  const follow = 'طيب، خلينا ناخد 5 دقايق.'
  infer = async (_, { messages, steps }) => {
    expect(messages.map((m) => m.text)).toEqual([question, reply.answer, 'What changed?'])
    expect(steps).toEqual([])
    return { answer: follow }
  }
  const next = await (await ask(reply.continuation)).json()
  expect(next.answer).toBe(follow)
  infer = async (_, { steps }) =>
    steps.length ? cite(reading, { handle, anchor }) : reread(entry.id, 5)
  const stale = await ask(next.continuation)
  expect(stale.status).toBe(409)
  expect(await stale.json()).toEqual({ error: 'Unavailable' })
  expect((await ask(next.continuation)).status).toBe(409)
})

it.each(['edit', 'redate', 'delete', 'regrant'])(
  'withholds a valid draft on %s during synthesis',
  async (changeType) => {
    const anchor = 'The harbor was empty.'
    const entry = await archive.entry(anchor)
    await change('grant')
    let changed: Promise<unknown> | undefined
    infer = async (_, { steps }) => {
      if (!steps.length) return reread(entry.id)
      const { handle } = steps[0]!.result as { handle: string }
      if (changeType === 'edit') changed = archive.rewrite(entry.id, anchor + ' At noon.')
      if (changeType === 'redate')
        changed = archive.payload.db.drizzle.execute(
          sql`UPDATE entries SET written_at = '2021-04-02' WHERE id = ${entry.id}`,
        )
      if (changeType === 'delete') changed = archive.trash(entry.id)
      if (changeType === 'regrant') changed = change('grant')
      await changed
      return cite('Perhaps it was quiet.', { handle, anchor })
    }
    const response = await ask()
    expect(changed).toBeDefined()
    await changed
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'Unavailable' })
  },
)

it('does not let one handle stand for a different opened window of the same entry', async () => {
  const anchor = 'A second visit.'
  const entry = await archive.entry('A first visit.'.padEnd(4000, '.') + anchor)
  await change('grant')
  let handles: string[] = []
  infer = async (_, { steps }) => {
    if (!steps.length) return reread(entry.id)
    if (steps.length === 1) return reread(entry.id, 4000)
    handles = steps.map((step) => (step.result as { handle: string }).handle)
    return cite('Possibly a return.', { handle: handles[0]!, anchor })
  }
  const response = await ask()
  expect(new Set(handles).size).toBe(2)
  expect(response.status).toBe(409)
  expect(await response.json()).toEqual({ error: 'Unavailable' })
})

function failureLog(channel: Environment) {
  const events = captureEvents()
  return (reason: string, detail: string | undefined) => {
    expect(events).toMatchObject([
      {
        event: 'archive.turn',
        level: 'warn',
        channel,
        outcome: 'unavailable',
        reason,
        steps: channel === 'telegram' ? 1 : 2,
        repairAttempts: channel === 'telegram' ? 0 : 2,
        repairReasons: channel === 'telegram' ? [] : [reason, reason],
        webActions: [],
        durationMs: expect.any(Number),
      },
    ])
    expect(events[0]?.detail).toBe(detail)
    expect(events[0]?.step).toBe(channel === 'telegram' ? 1 : undefined)
    expect(JSON.stringify(events)).not.toMatch(
      /https?:|private|secret|What changed|example\.invalid/iu,
    )
    events.length = 0
  }
}

it('keeps Telegram failures content-free even when a provider error includes the question', async () => {
  await change('grant', 'telegram')
  const checkLog = failureLog('telegram')
  for (const [reason, extra, failure] of [
    [
      'provider_abort',
      undefined,
      (text: string) => Object.assign(new Error(text), { name: 'AbortError' }),
    ],
    ['provider_error', 'unknown', (text: string) => new Error(text)],
    ['provider_error', 'upstream_http_5xx', () => new BrokerError('upstream_http_5xx')],
  ] as const) {
    infer = async (_, { messages }) => {
      throw failure(messages[0]!.text + ' https://example.invalid/secret')
    }
    const response = await chat({ turn })
    expect(response.status).toBe(409)
    expect(await response.text()).toBe('{"error":"Unavailable"}')
    checkLog(reason, extra)
  }
  await change('disconnect', 'telegram')
})

it('releases bilingual prose with a pasted host and verified evidence', async () => {
  await change('grant')
  const anchor = 'Flowers by the canal'
  const entry = await archive.entry(anchor + ' were yellow.')
  const text =
    'It happened on 2020-01-31. السبب: تغيير يومي. First: the source matters. A 5-year plan for 2026-2031 reached 80% (مثلاً) at 7:30. The ratio was 3.14 on x.com.'
  infer = async (_, { steps }) => {
    if (!steps.length) return reread(entry.id)
    const { handle } = steps[0]!.result as { handle: string }
    return cite(text, { handle, anchor })
  }
  const response = await post({
    action: 'ask',
    question: 'Compare https://x.com/example/status/123',
  })
  expect(response.status).toBe(200)
  const reply = await response.json()
  expect(reply.answer).toContain(text)
  expect(reply.evidence.sources).toHaveLength(1)
})

it.each([true, false])(
  'bounds citation repairs through the dashboard endpoint (recovery %s)',
  async (recover) => {
    await change('grant')
    const anchor = 'Synthetic purple lilies'
    const entry = await archive.entry(anchor + ' appeared in spring.')
    const events = captureEvents()
    let drafts = 0
    const reading = 'The season may matter.'
    infer = async (_, { steps, final, tools, guide }) => {
      if (!steps.length) return reread(entry.id)
      if (drafts++) {
        expect(final).toBe(true)
        expect(tools).toEqual([])
        expect(guide).toContain('markup_syntax')
        expect(guide).not.toMatch(/purple lilies|What changed|private marker/iu)
      }
      const { handle } = steps[0]!.result as { handle: string }
      return cite(recover && final ? reading : 'Private marker [1]', { handle, anchor })
    }
    const response = await ask()
    const reply = await response.json()
    expect(drafts).toBe(recover ? 2 : 3)
    expect(response.status).toBe(recover ? 200 : 409)
    if (recover) {
      expect(reply.answer).toContain(reading)
      expect(reply.answer).toContain('Entry ' + entry.id)
      expect(reply.evidence.sources).toHaveLength(1)
    } else expect(reply).toEqual({ error: 'Unavailable' })
    expect(events).toMatchObject([
      {
        event: 'archive.turn',
        channel: 'dashboard',
        steps: 2,
        repairAttempts: recover ? 1 : 2,
        repairReasons: recover ? ['claim_markup'] : ['claim_markup', 'claim_markup'],
        ...(recover
          ? { outcome: 'ok' }
          : { outcome: 'unavailable', reason: 'claim_markup', detail: 'markup_syntax' }),
      },
    ])
    expect(JSON.stringify(events)).not.toMatch(
      /purple lilies|What changed|private marker|season may matter|https?:/iu,
    )
  },
)

it('withholds unopened, altered and inline evidence before creating a continuation', async () => {
  const anchor = 'Café beside the pier.'
  const hidden = 'Outside the first window.'
  const entry = await archive.entry(anchor.padEnd(4000, 'x') + hidden)
  const reading = 'Maybe the place mattered.'
  await change('grant')
  const repeated = (count: number, width: number) => (handle: string) => ({
    answer: JSON.stringify({
      claims: Array(count).fill({ text: reading, sources: Array(width).fill({ handle, anchor }) }),
    }),
  })
  const invalid: [string, string, (handle: string) => { answer: string }][] = [
    ['handle_unknown', 'handle_not_opened', () => cite(reading, { handle: randomUUID(), anchor })],
    ['anchor_missing', 'anchor_not_found', (handle) => cite(reading, { handle, anchor: hidden })],
    [
      'anchor_missing',
      'anchor_not_found',
      (handle) => cite(reading, { handle, anchor: anchor.normalize('NFD') }),
    ],
    ['anchor_nonunique', 'anchor_not_unique', (handle) => cite(reading, { handle, anchor: 'xxx' })],
    [
      'anchor_missing',
      'anchor_not_found',
      (handle) => cite(reading, { handle, anchor }, { handle, anchor: hidden }),
    ],
    [
      'claim_markup',
      'markup_syntax',
      (handle) => cite('[visit](https://example.invalid)', { handle, anchor }),
    ],
    [
      'draft_schema',
      'draft_schema',
      (handle) => ({
        answer: JSON.stringify({
          claims: [
            { text: reading, sources: [{ handle, anchor, url: 'https://example.invalid' }] },
          ],
        }),
      }),
    ],
    [
      'claim_reserved_locator',
      'locator_explicit_ref',
      (handle) => cite('Entry 92 backs that up.', { handle, anchor }),
    ],
    [
      'claim_markup',
      'markup_quote',
      (handle) => cite('يوم ١٢ مايو كتبت «واضح».', { handle, anchor }),
    ],
    ['claim_markup', 'markup_quote', (handle) => cite('You wrote “no”.', { handle, anchor })],
    ['claim_markup', 'markup_bidi', (handle) => cite('It was clear.\u202e', { handle, anchor })],
    [
      'claim_excerpt',
      'source_copied',
      (handle) => cite('A thought. ' + anchor.normalize('NFD'), { handle, anchor }),
    ],
    ['claim_excerpt', 'source_copied', (handle) => cite(anchor, { handle, anchor })],
    [
      'draft_schema',
      'draft_schema',
      (handle) => ({
        answer: JSON.stringify({
          claims: [{ text: reading, sources: [{ handle, anchor, entryId: entry.id }] }],
        }),
      }),
    ],
    ['json_parse', 'json_parse', () => ({ answer: 'Synthetic broken draft' })],
    ['claim_limit', 'too_many_claims', repeated(41, 1)],
    ['claim_source_limit', 'too_many_claim_sources', repeated(1, 17)],
    ['source_pair_limit', 'too_many_source_pairs', repeated(9, 9)],
    [
      'claim_url',
      'url_scheme',
      (handle) => cite('Read https://example.invalid/private', { handle, anchor }),
    ],
    [
      'claim_url',
      'url_scheme',
      (handle) => cite('Read http://example.invalid', { handle, anchor }),
    ],
    [
      'claim_reserved_locator',
      'locator_explicit_ref',
      (handle) => cite('See E12.', { handle, anchor }),
    ],
    [
      'claim_reserved_locator',
      'locator_colon_label',
      (handle) => cite('claim:5', { handle, anchor }),
    ],
    ['claim_markup', 'markup_syntax', (handle) => cite('See [1].', { handle, anchor })],
  ]
  const checkLog = failureLog('dashboard')
  for (const [reason, detail, draft] of invalid) {
    let attempted = false
    infer = async (_, { steps }) => {
      if (!steps.length) return reread(entry.id)
      const { handle, passage } = steps[0]!.result as { handle: string; passage: string }
      expect(passage).toBe(anchor.padEnd(4000, 'x'))
      expect(handle).toBeTruthy()
      const result = draft(handle)
      attempted = true
      return result
    }
    const response = await ask()
    expect(attempted).toBe(true)
    checkLog(reason, detail)
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'Unavailable' })
  }
  infer = async (_, { messages }) => {
    expect(messages).toEqual([{ role: 'user', text: 'What changed?' }])
    return { answer: 'We can talk it through.' }
  }
  expect((await (await ask()).json()).answer).toBe('We can talk it through.')
})

it.each([
  ['year', '2017'],
  ['month', '2017-03'],
  ['exact', '2017-03-27'],
  ['undated', 'unknown'],
])(
  'respects %s precision on the event independently of the writing date',
  async (datePrecision, expected) => {
    const anchor = 'A lantern went out.'
    const entry = await archive.entry(anchor, { datePrecision, occurredAt: '2017-03-27' })
    await change('grant')
    infer = async (_, { steps }) => {
      if (!steps.length) return reread(entry.id)
      const { handle } = steps[0]!.result as { handle: string }
      return cite('It might have been dark.', { handle, anchor })
    }
    const { answer, evidence } = await (await ask()).json()
    expect(evidence.sources[0].detail).toBe(
      `recorded writing unknown · context ${expected} · [0, 19)`,
    )
    expect(answer.split('\n').at(-1)).toBe(
      `Entry ${entry.id} · passage [0, 19) · recorded writing unknown · context ${expected}`,
    )
  },
)

async function linkedEntry() {
  const body = '🌿 زهرة. Quiet mornings and bright skies.'
  const entry = await archive.entry(body, { kind: 'poem' })
  await change('grant')
  infer = async (_, { steps }) => {
    if (!steps.length) return reread(entry.id, 2)
    const { handle } = steps[0]!.result as { handle: string }
    return cite(
      'Maybe the weather mattered.',
      ...['زهرة', 'Quiet mornings', 'زهرة', 'mornings'].map((anchor) => ({ handle, anchor })),
    )
  }
  const reply = await (await ask()).json()
  const { key } = reply.evidence.sources[0]
  return { body, entry, reply, source: { action: 'source', key } }
}

it('opens only verified ranges on the original session across follow-ups and retires old links', async () => {
  const { body, entry, reply, source } = await linkedEntry()
  expect(reply.evidence.sources).toEqual([
    {
      key: source.key,
      label: 'Poem ' + entry.id + ' · 3 passages',
      detail: 'recorded writing unknown · context unknown · [2, 6) [8, 22) [14, 22)',
    },
  ])
  expect(source.key).not.toBe(reply.continuation)
  expect(JSON.stringify(reply)).not.toContain('زهرة')
  expect((await post(source, { origin })).status).toBe(403)
  expect((await post(source, { origin, cookie: await login() })).status).toBe(409)
  expect((await post({ ...source, entryId: entry.id })).status).toBe(400)
  expect((await post({ ...source, key: reply.continuation })).status).toBe(409)
  expect((await post({ ...source, key: randomUUID() })).status).toBe(409)
  infer = async (_, { messages }) => {
    expect(JSON.stringify(messages)).not.toContain(source.key)
    return { answer: 'Ordinary reply.' }
  }
  let token = reply.continuation
  for (let i = 0; i < 4; i++) {
    const response = await post(source)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(await response.json()).toMatchObject({
      body,
      ranges: [
        { start: 2, end: 6 },
        { start: 8, end: 22 },
        { start: 14, end: 22 },
      ],
    })
    const next = await ask(token)
    expect(next.status).toBe(200)
    token = (await next.json()).continuation
  }
  expect((await post(source)).status).toBe(409)
})

const boundary = async () => (await (await post({ action: 'boundary' })).json()).boundary as string

it('retires previous links and turns without touching another login or storing the chat', async () => {
  const { reply, source } = await linkedEntry()
  const before = await signature()
  const token = await boundary()
  const reset = { action: 'reset', mode: 'incognito', boundary: token }
  const other = { origin, cookie: await login() }
  const outside = await (await post({ action: 'ask', question: 'Independent' }, other)).json()
  expect((await post(reset, other)).status).toBe(409)
  expect((await post(source)).status).toBe(200)
  const result = await post(reset)
  expect(result.status).toBe(200)
  const start = await result.json()
  expect(start.mode).toBe('incognito')
  expect(start.boundary).not.toBe(token)
  expect((await post(source)).status).toBe(409)
  expect((await ask(reply.continuation)).status).toBe(409)
  const answer = await (await ask(start.continuation)).json()
  expect(answer.answer).toContain('Passages checked')
  expect(answer.evidence).toBeUndefined()
  expect((await post(reset)).status).toBe(409)
  expect((await post({ action: 'ask', question: 'Stale', boundary: token })).status).toBe(409)
  const frames: string[][] = []
  infer = async (_, { messages }) => {
    frames.push(messages.map((m) => m.text))
    return { answer: 'A second reading.' }
  }
  expect((await ask(answer.continuation)).status).toBe(200)
  expect(frames[0]).toEqual(['What changed?', answer.answer, 'What changed?'])
  const ordinary = await (
    await post({ action: 'reset', mode: 'new', boundary: start.boundary })
  ).json()
  expect((await ask(ordinary.continuation)).status).toBe(200)
  expect(frames[1]).toEqual(['What changed?'])
  expect(
    (
      await post(
        { action: 'ask', question: 'Follow-up', continuation: outside.continuation },
        other,
      )
    ).status,
  ).toBe(200)
  expect(frames[2]).toEqual(['Independent', outside.answer, 'Follow-up'])
  expect(await signature()).toEqual(before)
})

it('rejects ambiguous controls, stale switches and old continuations after reconnect or expiry', async () => {
  await change('grant')
  let calls = 0
  infer = async () => {
    calls++
    return { answer: 'Unexpected' }
  }
  const reset = { action: 'reset', mode: 'new', boundary: await boundary() }
  for (const question of [
    '/new',
    ' /incognito',
    '／new more',
    '\u200f/incognito سؤال',
    '/hermes other /send',
  ]) {
    expect((await post({ action: 'ask', question })).status).toBe(400)
  }
  for (const input of [
    { ...reset, question: 'Extra' },
    { ...reset, mode: 'resume' },
    { ...reset, boundary: undefined },
  ])
    expect((await post(input)).status).toBe(400)
  expect((await post(reset, { origin })).status).toBe(403)
  expect((await chat({ turn, mode: 'new' })).status).toBe(403)
  const first = await (await post(reset)).json()
  instance = randomUUID()
  expect((await post({ ...reset, boundary: first.boundary })).status).toBe(409)
  expect((await ask(first.continuation)).status).toBe(409)
  const next = { ...reset, boundary: await boundary() }
  await change('disconnect')
  await change('grant')
  expect((await post(next)).status).toBe(409)
  const last = await (
    await post({ ...reset, mode: 'incognito', boundary: await boundary() })
  ).json()
  try {
    vi.setSystemTime(Date.now() + 600000)
    expect((await ask(last.continuation)).status).toBe(409)
    expect((await post({ ...reset, boundary: last.boundary })).status).toBe(409)
  } finally {
    vi.useRealTimers()
  }
  expect(calls).toBe(0)
})

it('reports the unused login’s remaining time without extending it on reopen', async () => {
  await change('grant')
  const token = await boundary()
  const now = Date.now()
  try {
    vi.setSystemTime(now + 9 * 60000)
    const reopened = await (await post({ action: 'boundary' })).json()
    expect(reopened.boundary).toBe(token)
    expect(reopened.remaining).toBeGreaterThan(0)
    expect(reopened.remaining).toBeLessThanOrEqual(60000)
    vi.setSystemTime(now + 10 * 60000)
    expect(await boundary()).not.toBe(token)
  } finally {
    vi.useRealTimers()
  }
})

it('cancels inference on a verified reset and ignores late releases and duplicate controls', async () => {
  await change('grant')
  const token = await boundary()
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const started = new Promise<AbortSignal>((resolve) => {
    infer = async (_, __, signal) => {
      resolve(signal)
      await held
      return { answer: 'Late' }
    }
  })
  const pending = post({ action: 'ask', question: 'Previous', boundary: token })
  const signal = await started
  const reset = { action: 'reset', mode: 'incognito', boundary: token }
  const start = await (await post(reset)).json()
  expect(signal.aborted).toBe(true)
  release()
  expect((await pending).status).toBe(409)
  expect((await post(reset)).status).toBe(409)
  infer = async (_, { messages }) => ({ answer: messages.map((m) => m.text).join(' ') })
  const answer = await (await ask(start.continuation)).json()
  expect(answer.answer).toBe('What changed?')
})

it('rejects a legacy dashboard ask still under inspection when Incognito starts', async () => {
  await linkedEntry()
  const token = await boundary()
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const started = new Promise<void>((resolve) => {
    inspectDashboard = () => {
      inspectDashboard = undefined
      resolve()
      return held
    }
  })
  onTestFinished(() => {
    inspectDashboard = undefined
    release()
  })
  const stale = ask()
  await started
  const selected = await (
    await post({ action: 'reset', mode: 'incognito', boundary: token })
  ).json()
  expect(selected.mode).toBe('incognito')
  release()
  expect((await stale).status).toBe(409)
  const fresh = await ask(selected.continuation)
  expect(fresh.status).toBe(200)
  const answer = await fresh.json()
  expect(answer.answer).toContain('Passages checked')
  expect(answer.evidence).toBeUndefined()
})

it('rejects a Telegram inspection that finishes after a newer switch', async () => {
  await change('grant', 'telegram')
  const earlier = randomUUID()
  const control = randomUUID()
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const started = new Promise<void>((resolve) => {
    switches.set(earlier, async () => {
      resolve()
      await held
      return 'new'
    })
  })
  switches.set(control, async () => 'incognito')
  onTestFinished(() => {
    switches.clear()
    release()
  })
  const stale = chat({ turn: earlier })
  await started
  const selected = await (await chat({ turn: control })).json()
  expect(selected.mode).toBe('incognito')
  release()
  expect((await stale).status).toBe(409)
  expect((await chat({ turn: control, confirm: selected.continuation })).status).toBe(200)
})

it('does not prolong the idle deadline on a source read', async () => {
  const { source } = await linkedEntry()
  const start = Date.now()
  try {
    vi.setSystemTime(start + 9 * 60000)
    expect((await post(source)).status).toBe(200)
    vi.setSystemTime(start + 10 * 60000)
    expect((await post(source)).status).toBe(409)
  } finally {
    vi.useRealTimers()
  }
})

it.each(['edit', 'delete', 'regrant', 'withdraw', 'disconnect', 'offline', 'fresh turn'])(
  'closes a released link after %s without returning the original',
  async (reason) => {
    const { entry, source, body } = await linkedEntry()
    if (reason === 'edit') await archive.rewrite(entry.id, 'Earlier. ' + body)
    if (reason === 'delete') await archive.trash(entry.id)
    if (reason === 'regrant') await change('grant')
    if (reason === 'disconnect') await change('disconnect')
    if (reason === 'fresh turn') expect((await ask()).status).toBe(200)
    if (reason === 'withdraw') {
      const grant = await archive.payload.kv.get<{ revision: string }>(
        'archive:conversation:' + owner + ':dashboard',
      )
      await revoke(grant!.revision)
    }
    connected = reason !== 'offline'
    onTestFinished(() => {
      connected = true
    })
    const response = await post(source)
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error: 'Unavailable' })
  },
)

it('requires the issuing Telegram grant, reader and live binding independently of dashboard access', async () => {
  const { source } = await linkedEntry()
  await change('grant', 'telegram')
  onTestFinished(async () => {
    dedicated = false
    telegram = '747474'
    await change('disconnect', 'telegram')
  })
  expect((await (await chat({ turn })).json()).evidence).toBeUndefined()
  dedicated = true
  const result = await (await chat({ turn })).json()
  const target = { action: 'source', key: result.evidence.sources[0].key }
  expect((await post(source)).status).toBe(200)
  await change('disconnect')
  expect((await post(source)).status).toBe(409)
  expect((await post(target, { origin })).status).toBe(403)
  expect((await post(target, { origin, cookie: await login() })).status).toBe(200)
  telegram = '123'
  expect((await post(target)).status).toBe(409)
  telegram = '747474'
  await archive.payload.db.drizzle.execute(
    sql`UPDATE agents SET name=name WHERE id=${archive.agentId}`,
  )
  expect((await post(target)).status).toBe(409)
  const next = await (await chat({ turn })).json()
  target.key = next.evidence.sources[0].key
  expect((await post(target)).status).toBe(200)
  await change('disconnect', 'telegram')
  expect((await post(target)).status).toBe(409)
})

it('keeps the grant across logins and denies session, environment and revision reuse', async () => {
  await change('grant')
  infer = async () => ({ answer: 'Desk' })
  const { continuation } = await (await ask()).json()
  cookie = await login()
  expect((await ask(continuation)).status).toBe(409)
  expect((await ask()).status).toBe(200)
  expect((await chat({ turn })).status).toBe(409)
  await change('grant', 'telegram')
  telegram = '123'
  expect((await chat({ turn })).status).toBe(409)
  telegram = '747474'
  const answer = await (await chat({ turn })).json()
  expect(answer.answer).toBe('Desk')
  expect((await ask(answer.continuation)).status).toBe(409)
  await change('disconnect', 'telegram')
  expect((await ask()).status).toBe(200)
})

it('allows deep dashboard replies but requires live multipart capability for long Telegram replies', async () => {
  await change('grant')
  await change('grant', 'telegram')
  infer = async () => ({ answer: '🌧'.repeat(2048) })
  expect((await chat({ turn })).status).toBe(200)
  infer = async () => ({ answer: '🌧'.repeat(2049) })
  const original = await chat({ turn })
  infer = async () => ({ answer: '🌧'.repeat(6000) })
  expect((await ask()).status).toBe(200)
  infer = async () => ({ answer: '🌧'.repeat(6001) })
  const desk = await ask()
  expect(desk.status).toBe(409)
  expect(await desk.json()).toEqual({ error: 'Unavailable' })
  expect(original.status).toBe(409)
  expect(await original.json()).toEqual({ error: 'length' })
  expect((await chat({ turn, multipart: true })).status).toBe(403)
  expect((await chat({ turn, confirm: randomUUID() })).status).toBe(409)
  await change('disconnect', 'telegram')
})

it('reports missing Telegram access without inference when the grant outlives its permit', async () => {
  await change('grant', 'telegram')
  const grant = await archive.payload.kv.get<{ revision: string }>(
    'archive:conversation:' + owner + ':telegram',
  )
  await revoke(grant!.revision)
  let calls = 0
  infer = async () => {
    calls++
    return { answer: 'Unexpected' }
  }
  const response = await chat({ turn })
  expect(response.status).toBe(409)
  expect(await response.json()).toEqual({ error: 'access' })
  expect(calls).toBe(0)
  await change('disconnect', 'telegram')
})

it('withholds answers if the authenticated session expires during inference', async () => {
  await change('grant')
  infer = async () => {
    await archive.payload.db.drizzle.execute(
      sql`UPDATE users_sessions SET expires_at=now() WHERE _parent_id=${owner}`,
    )
    return { answer: 'Late' }
  }
  const result = await ask()
  expect(result.status).toBe(409)
  expect(await result.text()).not.toContain('Late')
  cookie = await login()
  infer = async () => ({ answer: 'Back' })
  expect((await ask()).status).toBe(200)
})

it.each(['dashboard', 'telegram'] as const)(
  'withholds late %s results on withdrawal, edit or isolation loss',
  async (host) => {
    const send = () => (host === 'dashboard' ? ask() : chat({ turn }))
    const entry = await archive.entry('Before.')
    await change('grant', host)
    infer = async () => {
      await archive.rewrite(entry.id, 'After.')
      return { answer: 'Late' }
    }
    expect((await send()).status).toBe(409)
    infer = async () => {
      connected = false
      return { answer: 'Late' }
    }
    expect((await send()).status).toBe(409)
    connected = true
    let regrant: Promise<unknown> | undefined
    infer = async () => {
      regrant = change('disconnect', host).then(() => change('grant', host))
      await regrant
      return { answer: 'Late' }
    }
    const result = await send()
    expect(regrant).toBeDefined()
    await regrant
    expect(result.status).toBe(409)
    expect(await result.text()).not.toContain('Late')
    infer = async () => ({ call: 'invalid', name: 'commit_entry_extraction', input: {} })
    expect((await send()).status).toBe(409)
  },
)

it('closes Telegram reads on the last step and rechecks access before release', async () => {
  await change('grant', 'telegram')
  const entry = await archive.entry('Synthetic orchard')
  for (const [outcome, error] of [
    ['read', 'limit'],
    ['edit', 'restart'],
    ['withdraw', 'Unavailable'],
  ] as const) {
    let calls = 0
    let withdrawal: Promise<unknown> | undefined
    infer = async (_, { tools, steps }) => {
      calls++
      const read = { call: String(calls), name: 'reread_original', input: { entryId: entry.id } }
      if (tools.length) return read
      expect(steps).toHaveLength(15)
      if (outcome === 'read') return read
      if (outcome === 'edit') await archive.rewrite(entry.id, 'Changed orchard')
      else {
        withdrawal = change('disconnect', 'telegram')
        await withdrawal
      }
      return { answer: 'Late' }
    }
    const response = await chat({ turn })
    if (outcome === 'withdraw') expect(withdrawal).toBeDefined()
    await withdrawal
    expect(calls).toBe(16)
    expect(response.status).toBe(409)
    expect(await response.json()).toEqual({ error })
  }
})

const waiting = sql`SELECT pid FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`

it('bounds a blocked source read and never sends the question to the model', async () => {
  await change('grant')
  const { id } = await archive.entry('Locked')
  let calls = 0
  infer = async () => {
    calls++
    return { answer: 'Unexpected' }
  }
  await archive.payload.db.drizzle.transaction(async (gate) => {
    await gate.execute(sql`SELECT id FROM entries WHERE id=${id} FOR UPDATE`)
    const response = ask()
    await expect.poll(async () => (await gate.execute(waiting)).rows.length).toBeGreaterThan(0)
    expect((await response).status).toBe(409)
    expect((await gate.execute(waiting)).rows).toHaveLength(0)
  })
  expect(calls).toBe(0)
  expect((await ask()).status).toBe(200)
})

it('rechecks session expiry after a source lock before sending anything to the model', async () => {
  await change('grant')
  const { id } = await archive.entry('Expires')
  let calls = 0
  infer = async () => {
    calls++
    return { answer: 'Unexpected' }
  }
  let reading: Promise<Response> | undefined
  await archive.payload.db.drizzle.transaction(async (gate) => {
    await gate.execute(sql`SELECT id FROM entries WHERE id=${id} FOR UPDATE`)
    reading = ask()
    await expect.poll(async () => (await gate.execute(waiting)).rows.length).toBeGreaterThan(0)
    await gate.execute(sql`UPDATE users_sessions SET expires_at=now() WHERE _parent_id=${owner}`)
  })
  expect((await reading)?.status).toBe(409)
  expect(calls).toBe(0)
  cookie = await login()
})

it.each(['answer', 'search'])(
  'cancels a blocked %s check before the disconnect can acquire its lock',
  async (step) => {
    await change('grant')
    const { id } = await archive.entry('Sealed')
    infer = async () => ({ answer: 'Prior' })
    const { continuation } = await (await ask()).json()
    let disconnect: Promise<unknown> | undefined
    let calls = 0
    await archive.payload.db.drizzle.transaction(async (gate) => {
      infer = async () => {
        calls++
        await gate.execute(sql`SELECT id FROM entries WHERE id=${id} FOR UPDATE`)
        return step === 'answer'
          ? { answer: 'Late' }
          : { call: 'search', name: 'search_originals', input: { term: 'Sealed' } }
      }
      const reading = ask(continuation)
      await expect.poll(async () => (await gate.execute(waiting)).rows.length).toBeGreaterThan(0)
      disconnect = change('disconnect')
      const response = await reading
      expect(response.status).toBe(409)
      expect(await response.text()).not.toMatch(/Late|Sealed/)
      expect((await gate.execute(waiting)).rows.length).toBeGreaterThan(0)
    })
    await disconnect
    await change('grant')
    expect((await ask(continuation)).status).toBe(409)
    expect(calls).toBe(1)
  },
)

it('binds the in-flight question to its login and aborts on stop', async () => {
  await change('grant')
  const other = { origin, cookie: await login() }
  const held = deferred<void>()
  const entered = deferred<AbortSignal>()
  infer = async (_, input, signal) => {
    entered.resolve(signal)
    await held.promise
    return { answer: 'Late' }
  }
  const question = '🌧'.repeat(12000)
  expect((await request({ action: 'ask', question: question + 'a' })).status).toBe(400)
  const start = await request({ action: 'ask', question })
  expect(start.status).toBe(202)
  const { turnId } = await start.json()
  const signal = await entered.promise
  const poll = { action: 'poll', turnId }
  const cancel = { action: 'cancel', turnId }
  try {
    expect((await request(poll, other)).status).toBe(409)
    expect((await request(cancel, other)).status).toBe(409)
    expect(await (await request(poll)).json()).toEqual({ status: 'running' })
    connected = false
    expect(await (await request(cancel)).json()).toEqual({ status: 'cancelled' })
    expect(signal.aborted).toBe(true)
  } finally {
    connected = true
    held.resolve()
  }
  expect((await request(poll)).status).toBe(409)
})

it('survives idle expiry during a long follow-up and starts a fresh idle window', async () => {
  await change('grant')
  infer = async () => ({ answer: 'First' })
  const first = await (await ask()).json()
  const now = Date.now()
  try {
    vi.setSystemTime(now + 590000)
    infer = async () => {
      vi.setSystemTime(now + 1060000)
      return { answer: 'Deep' }
    }
    const next = await (await ask(first.continuation)).json()
    expect(next.answer).toBe('Deep')
    vi.setSystemTime(now + 1100000)
    infer = async () => ({ answer: 'Still active' })
    expect((await ask(next.continuation)).status).toBe(200)
  } finally {
    vi.useRealTimers()
  }
})

async function completedPoll() {
  const { turnId } = await (await request({ action: 'ask', question: 'Synthetic' })).json()
  await expect
    .poll(async () => (await (await request({ action: 'boundary' })).json()).remaining)
    .toBeLessThanOrEqual(60000)
  return () => request({ action: 'poll', turnId })
}

it('rechecks a reply after the polling transaction times out on a locked source', async () => {
  await change('grant')
  const { id } = await archive.entry('Synthetic lock')
  infer = async () => ({ answer: 'Checked again' })
  const poll = await completedPoll()
  await archive.payload.db.drizzle.transaction(async (gate) => {
    await gate.execute(sql`SELECT id FROM entries WHERE id=${id} FOR UPDATE`)
    const reading = poll()
    await expect.poll(async () => (await gate.execute(waiting)).rows.length).toBeGreaterThan(0)
    expect(await (await reading).json()).toEqual({ status: 'running' })
    await expect.poll(async () => (await gate.execute(waiting)).rows.length).toBe(0)
  })
  expect(await (await poll()).json()).toMatchObject({
    status: 'completed',
    answer: 'Checked again',
  })
})

it.each(['inspection', 'verification'])(
  'keeps a completed reply private and single-use across a slow poll %s',
  async (stage) => {
    await change('grant')
    let calls = 0
    infer = async () => {
      calls++
      return { answer: 'Held reply' }
    }
    const poll = await completedPoll()
    const held = deferred<void>()
    const block = () => held.promise
    inspectDashboard =
      stage === 'inspection'
        ? block
        : async () => {
            inspectDashboard = block
          }
    try {
      const pending = await poll()
      expect(pending.status).toBe(200)
      expect(await pending.json()).toEqual({ status: 'running' })
    } finally {
      inspectDashboard = undefined
      held.resolve()
    }
    expect(await (await poll()).json()).toMatchObject({ status: 'completed', answer: 'Held reply' })
    expect((await poll()).status).toBe(409)
    expect(calls).toBe(1)
  },
)

it.each(['expired', 'edited', 'released'])(
  'withholds an %s result on a later poll',
  async (outcome) => {
    await change('grant')
    const entry = await archive.entry('Synthetic lantern')
    infer = async () => ({ answer: 'Verified reply' })
    const poll = await completedPoll()
    try {
      if (outcome === 'expired') vi.setSystemTime(Date.now() + 61000)
      if (outcome === 'edited') await archive.rewrite(entry.id, 'Revised lantern')
      if (outcome === 'released')
        expect(await (await poll()).json()).toMatchObject({
          status: 'completed',
          answer: 'Verified reply',
        })
      const refused = await poll()
      expect(refused.status).toBe(409)
      expect(await refused.text()).not.toContain('Verified reply')
    } finally {
      vi.useRealTimers()
    }
  },
)
