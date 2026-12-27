import { createError, initLogger, mergeEvlogConfig, type WideEvent } from 'evlog'
import { redactEvent, resolveRedactConfig } from 'evlog/toolkit'
import { afterEach, expect, it, vi } from 'vitest'

import evlogConfig, { normalizeRoutePath } from '../../../evlog.config'
import { createEvlogRequestHandler, isQuietSuccessPath, toSafeStartError } from './evlog'

const generic = { name: 'Error', message: 'Unhandled request error' }
const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/
const telegram = '/api/archive/conversation/telegram'

function capture() {
  const events: WideEvent[] = []
  const handle = createEvlogRequestHandler(
    mergeEvlogConfig(evlogConfig, {
      silent: true,
      drain: ({ event }) => {
        events.push(event)
      },
    }),
  )
  return { handle, events }
}

afterEach(() => {
  vi.unstubAllEnvs()
  initLogger()
})

function request(path: string, init?: RequestInit) {
  return new Request(new URL(path, 'http://localhost'), init)
}

it.each([
  ['/', 200],
  ['/api/users/me', 200],
  ['/en', 301],
  ['/missing', 404],
  [telegram + '/other', 200],
] as const)('records one GET event for %s', async (path, status) => {
  const { handle, events } = capture()
  const response = await handle(request(path), () => new Response(null, { status }))
  expect(response.status).toBe(status)
  expect(events).toHaveLength(1)
  expect(events[0]).toMatchObject({
    method: 'GET',
    path: normalizeRoutePath(path),
    status,
    service: 'salahmohsen-com',
    durationMs: expect.any(Number),
    duration: expect.any(String),
    environment: expect.any(String),
    level: 'info',
    timestamp: expect.any(String),
    requestId: expect.any(String),
  })
  expect(events[0]?.durationMs).toBeGreaterThanOrEqual(0)
})

it.each([
  ['/admin/reset/secret-token-123', '/admin/reset/:token'],
  ['http://localhost/admin//reset/tok?x=1', '/admin/reset/:token'],
  ['/admin/verify/secret-token-123', '/admin/verify/:token'],
  ['/admin/collections/entries/42', '/admin/collections/entries/:id'],
  ['/admin/collections/entries/create', '/admin/collections/entries/create'],
  ['/admin/collections/entries/create/more', '/admin/collections/entries/:id'],
  ['/admin/collections/unknown-secret', '/admin/*'],
  ['/admin/globals/archive-profile', '/admin/globals/archive-profile'],
  ['/admin/globals/private', '/admin/*'],
  ['/api/globals/archive-profile/private', '/api/globals/archive-profile/*'],
  ['/api/users/verify/secret-tok', '/api/users/verify/:token'],
  ['/api/private-media/file/my%20diary%202026.pdf', '/api/private-media/file/:filename'],
  ['/api/entries/42', '/api/entries/:id'],
  ['/api/users/me', '/api/users/me'],
  ['/api/users/versions/123', '/api/users/versions/:id'],
  ['/api/payload-preferences/nav', '/api/payload-preferences/:key'],
  ['/api/unknown-secret/123', '/api/*'],
  ['/personal-unknown-path', '/:unmatched'],
  ['/missing', '/:unmatched'],
  ['http://user:pass@[bad/path?q=1', '/invalid-url'],
  ['/assets/app-12345678.js', '/assets/_'],
  ['/_serverFn/private', '/_serverFn/:id'],
  [telegram + '/', telegram],
])('templates %s', (path, expected) => {
  expect(normalizeRoutePath(path)).toBe(expected)
})

it.each(['private-member-jordan', 'req_1.2-3', 'unsafe request id', 'x'.repeat(129)])(
  'keeps private request data out of the event',
  async (id) => {
    const { handle, events } = capture()
    const input = request('/?where[body][contains]=diary-secret&token=xyz', {
      method: 'POST',
      headers: {
        cookie: 'session=private-cookie',
        authorization: 'Bearer private-auth',
        'x-api-key': 'private-key',
        'x-request-id': id,
      },
      body: JSON.stringify({ prompt: 'private diary' }),
    })
    await handle(input, () => new Response(null))
    expect(events).toMatchObject([
      {
        method: 'POST',
        path: '/',
        requestId: expect.stringMatching(uuid),
      },
    ])
    const json = JSON.stringify(events)
    expect(json).not.toMatch(/where|diary|token|xyz|cookie|auth|private|prompt|headers/i)
    expect(json).not.toContain(id)
    expect(input.bodyUsed).toBe(false)
  },
)

it.each(['development', 'production'])('redacts cloned events in %s', (environment) => {
  vi.stubEnv('NODE_ENV', environment)
  const config = resolveRedactConfig(evlogConfig.redact)
  expect.assert(config)
  const fields = {
    cookie: 'private-cookie',
    prompt: 'private-prompt',
    diary: 'private-diary',
    content: 'private-content',
    body: 'private-body',
    headers: { key: 'private-key' },
    query: 'private-query',
    payload: { document: 'private-document' },
  }
  const secrets = [
    'writer@example.com',
    'Bearer abcdefghijklmnopqrstuvwxyz1234567890',
    'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop',
    'sk-ant-api03-abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
    'postgres://user:pass@host',
    '?filter=private-filter',
  ]
  const sample: WideEvent = {
    ...fields,
    nested: fields,
    secrets,
    level: 'error',
    environment,
    service: 'test',
    timestamp: new Date().toISOString(),
    path: '/admin/reset/private-token?where=private-path',
    route: '/api/entries/private-item#private-route',
    error: {
      name: 'EvlogError',
      message: 'private-message',
      stack: 'private-stack',
      cause: 'private-cause',
      status: 502,
      code: 'DB:FAIL',
      detail: 'private-detail',
    },
  }
  const result = redactEvent(sample, config)
  expect(result).toMatchObject({ path: '/admin/reset/:token', route: '/api/entries/:id' })
  expect(result.error).toEqual({ ...generic, name: 'EvlogError', status: 502 })
  for (const key of Object.keys(fields)) expect(result).not.toHaveProperty(key)
  const json = JSON.stringify(result)
  expect(json).not.toContain('private-')
  for (const secret of secrets) expect(json).not.toContain(secret)
  expect(sample.path).toBe('/admin/reset/private-token?where=private-path')
})

async function checkFailure(failure: unknown, status: number, metadata: object) {
  const { handle, events } = capture()
  await expect(handle(request(telegram), () => Promise.reject(failure))).rejects.toBe(failure)
  expect(events).toMatchObject([{ status, level: 'error' }])
  expect(events[0]?.error).toEqual(metadata)
  expect(JSON.stringify(events)).not.toMatch(/private|JORDAN_SECRET|stack|cause/i)
  const safe = toSafeStartError(failure)
  expect(safe).toBeInstanceOf(Error)
  expect(safe).toMatchObject({ message: 'HTTPError', status, stack: undefined })
}

it.each(['development', 'production'])('strips EvlogError fields in %s', async (environment) => {
  vi.stubEnv('NODE_ENV', environment)
  const failure = createError({
    status: 422,
    message: 'private-message',
    why: 'private-why',
    fix: 'private-fix',
    link: 'https://example.com/private-link',
    data: { text: 'private-data' },
    internal: { detail: 'private-internal' },
    cause: new Error('private-cause'),
  })
  await checkFailure(failure, 422, { ...generic, name: 'EvlogError', status: 422 })
})

it.each([200, 301, 999, NaN, 403.5])(
  'rejects invalid status %s and private identifiers',
  async (status) => {
    const failure = {
      status,
      name: 'PrivateMemberError',
      message: 'private',
      code: 'JORDAN_SECRET',
    }
    await checkFailure(failure, 500, generic)
  },
)

it('preserves inherited names and HTTP statusCode', async () => {
  const failure = Object.assign(new TypeError('private'), {
    statusCode: 403,
    code: 'JORDAN_SECRET',
  })
  await checkFailure(failure, 403, { ...generic, name: 'TypeError', status: 403 })
})

function hostileError() {
  const failure = Object.create({ name: 'APIError', status: 403, statusCode: 422 })
  for (const key of ['name', 'status', 'statusCode', 'message', 'toString']) {
    Object.defineProperty(failure, key, {
      get() {
        throw new Error('private-getter')
      },
    })
  }
  return failure
}

it('stops at shadowing accessors and ignores inherited getters', async () => {
  await checkFailure(hostileError(), 500, generic)
  await checkFailure(Object.create(hostileError()), 500, generic)
})

const headers = { 'content-type': 'text/event-stream', 'transfer-encoding': 'chunked' }

it.each(['/', telegram])('keeps stream failures on %s', async (path) => {
  for (const failure of [new Error('private-stream-secret'), hostileError()]) {
    const { handle, events } = capture()
    const body = new ReadableStream({
      pull(controller) {
        controller.error(failure)
      },
    })
    const response = await handle(request(path), () => new Response(body, { headers }))
    await expect(response.body?.getReader().read()).rejects.toBe(failure)
    expect(events).toMatchObject([{ path, level: 'error' }])
    expect(events[0]?.error).toEqual(generic)
    expect(JSON.stringify(events)).not.toContain('private')
  }
})

it('forwards stream bytes and finishes once on close or cancellation', async () => {
  const { handle, events } = capture()
  const response = await handle(
    request('/'),
    () => new Response('data: 1', { headers, status: 201 }),
  )
  expect(events).toHaveLength(0)
  expect(response.headers.has('transfer-encoding')).toBe(false)
  expect(await response.text()).toBe('data: 1')
  expect(events).toMatchObject([{ status: 201 }])
  const open = await handle(request('/'), () => new Response(new ReadableStream(), { headers }))
  await open.body?.cancel()
  expect(events).toMatchObject([{ status: 201 }, { status: 200 }])
})

it.each([telegram, telegram + '/', '/assets/app-12345678.js', '/favicon.ico', '/robots.txt'])(
  'omits routine success for %s',
  async (path) => {
    const { handle, events } = capture()
    const response = await handle(request(path), () => new Response(null))
    expect(response.status).toBe(200)
    expect(events).toEqual([])
  },
)

it('limits quiet successes to the Telegram endpoint', () => {
  expect(isQuietSuccessPath(telegram + '/')).toBe(true)
  expect(isQuietSuccessPath(telegram + '/other')).toBe(false)
})

it.each([400, 401, 409, 500])('retains Telegram HTTP %i', async (status) => {
  const { handle, events } = capture()
  await handle(request(telegram + '/'), () => new Response(null, { status }))
  expect(events).toMatchObject([{ path: telegram, status }])
})

it.each([
  ['/en', 301, 1],
  [telegram, 200, 0],
  [telegram + '/', 409, 1],
] as const)('rethrows a response from %s with status %i', async (path, status, count) => {
  const { handle, events } = capture()
  const response = new Response(null, { status })
  await expect(handle(request(path), () => Promise.reject(response))).rejects.toBe(response)
  expect(events).toHaveLength(count)
  expect(toSafeStartError(response)).toBe(response)
  if (count)
    expect(events[0]).toMatchObject({ path: normalizeRoutePath(path), status, level: 'info' })
})
