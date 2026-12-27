import type { WideEvent } from 'evlog'
import { redactEvent, resolveRedactConfig } from 'evlog/toolkit'
import { expect, it, vi } from 'vitest'
import evlogConfig, { normalizeRoutePath, telegramPath as telegram } from '../../../evlog.config'
import { captureRequests as capture } from '../../../test/evlog.test-utils'

const uuid = /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/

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
    const input = new Request('http://localhost/?where[body][contains]=diary-secret&token=xyz', {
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
  expect(result.error).toEqual({
    message: 'Unhandled request error',
    name: 'EvlogError',
    status: 502,
  })
  for (const key of Object.keys(fields)) expect(result).not.toHaveProperty(key)
  const json = JSON.stringify(result)
  expect(json).not.toContain('private-')
  for (const secret of secrets) expect(json).not.toContain(secret)
  expect(sample.path).toBe('/admin/reset/private-token?where=private-path')
})
