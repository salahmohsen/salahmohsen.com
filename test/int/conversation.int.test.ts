import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { handleEndpoints } from 'payload'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { revoke } from '@/modules/archive/collections/access/permits'
import { conversationEndpoints } from '@/modules/archive/collections/conversation/endpoints'
import type { Broker } from '@/modules/archive/collections/conversation/broker'
import { conversationPath, type Environment } from '@/modules/archive/model/conversation'
import { archiveMcp } from '../archive-mcp.test-utils'

const archive = archiveMcp({ scopedReader: true })
const origin = process.env.SERVER_URL ?? 'http://localhost'
const credentials = { email: randomUUID() + '@example.com', password: randomUUID() }
let owner: number
let cookie: string
const instance = randomUUID()
const turn = randomUUID()
let telegram = '747474'
let connected = true
let infer: Broker['infer'] = async () => ({ answer: 'Synthetic' })
const pin = () => [owner, archive.agentId, '747474'].join(':')
const broker: Broker = {
  async inspect(admission) {
    if (!connected || (admission.turn && admission.turn !== turn)) throw new Error('Disconnected')
    const { environment } = admission
    const binding =
      environment === 'dashboard' ? 'desk' : [owner, archive.agentId, telegram, '12345'].join(':')
    return { ...admission, owner, binding, instance, question: 'Synthetic' }
  },
  infer: (...args) => infer(...args),
}
const login = async () =>
  archive.sanitized.cookiePrefix +
  '-token=' +
  (await archive.payload.login({ collection: 'users', data: credentials })).token
const post = (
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
const chat = (body: object) =>
  post(
    body,
    { authorization: 'agents API-Key ' + archive.agentKey },
    conversationPath + '/telegram',
  )
const ask = (continuation?: string) =>
  post({ action: 'ask', question: 'What changed?', continuation })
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
  infer = async (_, input) => {
    if (!input.steps.length)
      return { call: 's', name: 'search_originals', input: { term: 'orchard' } }
    return { answer: JSON.stringify(input.steps[0]?.result) }
  }
  const limited = await (await ask()).json()
  expect(JSON.parse(limited.answer).matches.map((m: { entryId: number }) => m.entryId)).toEqual([
    b.id,
  ])
  await change('grant')
  infer = async (_, { steps, tools }) => {
    if (!steps.length) {
      const search = tools.find((t) => t.name === 'search_originals')
      expect(search?.parameters.properties).toHaveProperty('offset')
      return { call: 'page', name: 'search_originals', input: { term: 'orchard', offset: 1 } }
    }
    expect(steps[0]?.result).toMatchObject({ matches: [{ entryId: b.id }], nextOffset: null })
    return { answer: 'Last page' }
  }
  expect((await (await ask()).json()).answer).toBe('Last page')
  infer = async (_, { steps, tools }) => {
    expect(tools.map((t) => t.name)).toEqual([
      'browse_originals',
      'search_originals',
      'reread_original',
    ])
    const entryId = [a.id, b.id][steps.length]
    if (entryId) return { call: 'r' + entryId, name: 'reread_original', input: { entryId } }
    expect(JSON.stringify(steps)).toContain('expected quiet')
    expect(JSON.stringify(steps)).toContain('preferred noise')
    return { answer: 'It depends on the visit.' }
  }
  const answer = await (await ask()).json()
  expect(answer.answer).toBe('It depends on the visit.')
  expect(await signature()).toEqual(before)
  expect(
    JSON.stringify(await archive.payload.kv.get('archive:conversation:' + owner + ':dashboard')),
  ).not.toMatch(/orchard|visit|changed/u)
  await archive.rewrite(a.id, 'Edited.')
  expect((await ask(answer.continuation)).status).toBe(409)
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
    return { answer: 'Done' }
  }
  expect((await ask()).status).toBe(200)
  const page = {
    matches: [
      {
        entryId: recollection.id,
        count: 1,
        offsets: [0],
        occurredAt,
        datePrecision: 'circa',
        writtenAt,
      },
      {
        entryId: crossing.id,
        count: 1,
        offsets: [0],
        occurredAt: '2021-02-03T00:00:00.000Z',
        datePrecision: 'exact',
        writtenAt: null,
      },
    ],
    nextOffset: null,
  }
  expect(pages).toEqual([page, page])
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
  const drafts = [invented, 'Entry #' + entry.id, 'التدوينة رقم ' + entry.id]
  for (const answer of drafts) {
    let searched = false
    infer = async (_, { steps }) => {
      if (!steps.length) return { call: 's', name: 'search_originals', input: { term: 'الفنار' } }
      searched = true
      expect(steps[0]?.result).toMatchObject({
        matches: expect.arrayContaining([expect.objectContaining({ entryId: entry.id })]),
      })
      return { answer }
    }
    const response = await send()
    expect(searched).toBe(true)
    statuses.push(response.status)
  }
  expect(statuses).toEqual([409, 409, 409, 409])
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
      expect(steps).toHaveLength(11)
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
    expect(calls).toBe(12)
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
