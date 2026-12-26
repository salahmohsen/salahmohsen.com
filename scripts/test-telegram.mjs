import { deepStrictEqual } from 'node:assert'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { getPayload, handleEndpoints } from 'payload'
import { requireLocalDatabase } from '../test/local-env.test-utils.ts'
import { plainTextToLexical } from '../src/modules/archive/model/entry-text.ts'
import { conversationEndpoints } from '../src/modules/archive/collections/conversation/endpoints.ts'
import { privateBroker } from '../src/modules/archive/collections/conversation/broker.ts'
import { telegramEndpoint } from '../src/modules/archive/collections/access/telegram.ts'
import { revoke } from '../src/modules/archive/collections/access/permits.ts'

requireLocalDatabase(process.env)
if (
  process.env.NODE_ENV !== 'test' ||
  !new URL(process.env.DATABASE_URL).pathname.startsWith('/brain_')
)
  throw new Error('Use a disposable local brain_ database')
const config = await (await import('../src/payload.config.ts')).default
const payload = await getPayload({ config })
const tag = randomUUID()
const credentials = { email: tag + '@example.com', password: randomUUID() }
const create = async (collection, data) =>
  (await payload.create({ collection, data, overrideAccess: true })).id
const owner = await create('users', credentials)
const apiKey = randomUUID()
const agent = await create('agents', { name: tag, apiKey, scopedReader: true })
const entry = await create('entries', {
  title: tag,
  kind: 'diary',
  writtenAt: '1999-12-31T00:00:00.000Z',
  body: plainTextToLexical('Synthetic orchard. Private marker ' + tag),
})
const cookie =
  config.cookiePrefix +
  '-token=' +
  (await payload.login({ collection: 'users', data: credentials })).token
const telegram = '747474'
const origin = process.env.SERVER_URL
const endpoint = telegramEndpoint([owner, agent, telegram].join(':'))
config.endpoints.unshift(endpoint)
if (process.env.TEST_DIALOGUE)
  config.endpoints.unshift(
    ...conversationEndpoints(
      owner,
      privateBroker(process.env.TEST_DIALOGUE),
      [owner, agent, telegram].join(':'),
    ),
  )
const send = (value) => process.stdout.write(JSON.stringify(value) + '\n')

async function post(path, body) {
  const headers = ['archive/invitation', 'archive/conversation'].includes(path)
    ? { origin, cookie }
    : {
        authorization: 'agents API-Key ' + apiKey,
        accept: 'application/json, text/event-stream',
      }
  const response = await handleEndpoints({
    config,
    request: new Request(origin + '/api/' + path, {
      method: 'POST',
      headers: { ...headers, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })
  return { status: response.status, data: await response.json() }
}

async function decide(action) {
  const list = await post('archive/invitation', { action: 'chats' })
  const item = list.data.find((row) => row.agentId === agent)
  deepStrictEqual([item.chat, item.mode, item.entryIds], [telegram, 'read', [entry]])
  const decision = { action, review: item.review, agentId: agent }
  if (action === 'approve') decision.allowSuggestion = false
  return post('archive/invitation', decision)
}

async function dispatch({ path, body, id }) {
  if (path === 'decision') return send(await decide(body))
  if (path === 'withdraw-permit') {
    const grant = await payload.kv.get('archive:conversation:' + owner + ':telegram')
    await revoke(grant.revision)
    return send({ id, status: 200, data: {} })
  }
  send({ id, ...(await post(path, body)) })
}

const samples = []
const connection = await payload.db.pool.connect()
try {
  await connection.query(
    "SELECT pg_advisory_lock(hashtext('test.discovery-deletion-revokes-all-invitations'))",
  )
  if (process.env.TEST_DIALOGUE) {
    for (let i = 1; i <= 105; i++) {
      const weather = i % 2 ? 'Rain مطر' : 'Drought جفاف'
      const id = await create('entries', {
        title: tag + i,
        kind: 'diary',
        writtenAt: new Date(Date.UTC(2000, 0, i)).toISOString(),
        body: plainTextToLexical(tag + ' ' + weather),
      })
      samples.push(id)
    }
  }
  send({ owner, agent, telegram, entry, tag, samples })
  const pending = new Set()
  for await (const line of createInterface({ input: process.stdin })) {
    const reply = dispatch(JSON.parse(line))
    pending.add(reply)
    void reply.finally(() => pending.delete(reply))
  }
  await Promise.all(pending)
} finally {
  connection.release(true)
  for (const [collection, id] of [
    ['agents', agent],
    ...samples.map((id) => ['entries', id]),
    ['entries', entry],
    ['users', owner],
  ])
    await payload.delete({ collection, id, overrideAccess: true })
  await payload.destroy()
}
