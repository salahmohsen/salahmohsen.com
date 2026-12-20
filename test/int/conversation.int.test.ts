import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { handleEndpoints } from 'payload'
import { afterAll, beforeAll, expect, it } from 'vitest'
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
    infer = async () => {
      await change('disconnect', host)
      await change('grant', host)
      return { answer: 'Late' }
    }
    const result = await send()
    expect(result.status).toBe(409)
    expect(await result.text()).not.toContain('Late')
    infer = async () => ({ call: 'invalid', name: 'commit_entry_extraction', input: {} })
    expect((await send()).status).toBe(409)
  },
)
