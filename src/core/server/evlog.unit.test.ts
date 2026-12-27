import { createError, initLogger } from 'evlog'
import { getRedactConfig, redactEvent } from 'evlog/toolkit'
import { deferred } from '../../../test/conversation.test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import { normalizeRoutePath } from '../../../evlog.config'
import {
  captureRequests as capture,
  captureEvents,
  recording,
} from '../../../test/evlog.test-utils'
import {
  configureEvlog,
  createEvlogRequestHandler,
  enrichWideEvent,
  type EvlogRecordingOptions,
  hasWideEventCollector,
  isQuietSuccessPath,
  recordWideEventItem,
  safeErrorName,
  toSafeStartError,
  withWideEvent,
} from './evlog'

const generic = { name: 'Error', message: 'Unhandled request error' }
const telegram = '/api/archive/conversation/telegram'

afterEach(() => {
  vi.unstubAllEnvs()
  configureEvlog()
})

function request(path: string) {
  return new Request(new URL(path, 'http://localhost'))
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

const privateFields = {
  path: '/admin/reset/private-token?where=private-query',
  prompt: 'private-prompt',
  headers: { key: 'private-header' },
  apiKey: 'private-key',
}

function expectRedacted(event: unknown) {
  expect(event).toMatchObject({ path: '/admin/reset/:token', apiKey: '[REDACTED]' })
  expect(event).not.toHaveProperty('prompt')
  expect(event).not.toHaveProperty('headers')
  expect(JSON.stringify(event)).not.toContain('private-')
}

it.each(['development', 'production'])('protects request recording options in %s', async (env) => {
  vi.stubEnv('NODE_ENV', env)
  for (const overrides of [{}, { redact: false }]) {
    const { events, options } = recording()
    const handle = createEvlogRequestHandler({ ...options, ...overrides } as EvlogRecordingOptions)
    await handle(request(privateFields.path), () => {
      enrichWideEvent(privateFields)
      return new Response(null)
    })
    expect(events).toHaveLength(1)
    expectRedacted(events[0])
  }
})

it.each(['development', 'production'])('restores replaced redaction in %s', async (env) => {
  vi.stubEnv('NODE_ENV', env)
  configureEvlog({ silent: true })
  const project = getRedactConfig()
  initLogger({ redact: true, silent: true })
  const replacement = getRedactConfig()
  expect.assert(replacement)
  const restored = await withWideEvent('job', {}, async () => getRedactConfig())
  expect.assert(restored)
  expect(restored).not.toBe(replacement)
  expect(restored).toEqual(project)
  expect(getRedactConfig()).toBe(restored)
  expectRedacted(redactEvent(privateFields, restored))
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

it.each(['development', 'production'])('redacts standalone events in %s', async (env) => {
  vi.stubEnv('NODE_ENV', env)
  const events = captureEvents()
  enrichWideEvent({ outside: true })
  expect(hasWideEventCollector('items')).toBe(false)
  expect(recordWideEventItem('items', {})).toBe(false)
  await withWideEvent(
    'job',
    { apiKey: 'private-key' },
    async (ctx) => {
      ctx.setLevel('warn')
      ctx.set({ nested: { prompt: 'private-text' } })
      expect(hasWideEventCollector('items')).toBe(true)
      expect(recordWideEventItem('items', { count: 1 })).toBe(true)
    },
    { collectors: ['items'] },
  )
  expect(events).toMatchObject([
    {
      event: 'job',
      level: 'warn',
      items: [{ count: 1 }],
      durationMs: expect.any(Number),
      duration: expect.any(String),
    },
  ])
  expect(JSON.stringify(events)).not.toMatch(/outside|private/)
})

function startTurn(steps: number) {
  const gate = deferred<void>()
  const done = withWideEvent(
    'turn',
    {},
    async () => {
      recordWideEventItem('webActions', { count: steps })
      await gate.promise
      enrichWideEvent({ steps })
      recordWideEventItem('webActions', { count: steps + 1 })
    },
    { collectors: ['webActions'] },
  )
  return { gate, done }
}

it.each(['A', 'B'])('isolates overlapping turns when %s finishes first', async (first) => {
  const events = captureEvents()
  const a = startTurn(1)
  const b = startTurn(3)
  const order = first === 'A' ? [a, b] : [b, a]
  for (const turn of order) {
    turn.gate.resolve()
    await turn.done
  }
  const expectedA = { event: 'turn', steps: 1, webActions: [{ count: 1 }, { count: 2 }] }
  const expectedB = { event: 'turn', steps: 3, webActions: [{ count: 3 }, { count: 4 }] }
  expect(events).toMatchObject(first === 'A' ? [expectedA, expectedB] : [expectedB, expectedA])
})

it('isolates background work across HTTP completion', async () => {
  const { handle, events } = capture()
  const gate = deferred<void>()
  let job: Promise<void> | undefined
  await handle(request('/'), () => {
    enrichWideEvent({ archive: { route: 'conversation' } })
    job = withWideEvent('job', {}, async () => {
      enrichWideEvent({ steps: 1 })
      await gate.promise
      enrichWideEvent({ steps: 2 })
    })
    enrichWideEvent({ archive: { outcome: 'accepted' } })
    return new Response(null, { status: 202 })
  })
  gate.resolve()
  await job
  expect(events).toMatchObject([
    { status: 202, archive: { route: 'conversation', outcome: 'accepted' } },
    { event: 'job', steps: 2 },
  ])
  expect(events[0]).not.toHaveProperty('steps')
  expect(events[1]).not.toHaveProperty('archive')
})

it('only reads allowlisted error names from data properties', () => {
  expect(safeErrorName(hostileError())).toBe('Error')
  expect(safeErrorName({ name: 'PrivateError' })).toBe('Error')
  expect(safeErrorName(new TypeError())).toBe('TypeError')
})
