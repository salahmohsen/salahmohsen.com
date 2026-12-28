import { enrichWideEvent } from '@/core/server/evlog'
import { captureEvents, captureRequests } from '../../../../../test/evlog.test-utils'
import { firecrawl } from '../providers/firecrawl'
import { expect, it } from 'vitest'
import { ConversationError } from '../error'
import { z } from 'zod'
import { readReply } from './dialogue'
import {
  BrokerError,
  observed,
  observeRequest,
  repairableFailure,
  repairableReasons,
  withhold,
} from './failure'

const secret = 'synthetic private question https://private.invalid/secret'
const abort = new DOMException(secret, 'AbortError')
const timeout = new DOMException(secret, 'TimeoutError')
const timedAbort = Object.assign(new Error(secret, { cause: timeout }), { name: 'AbortError' })

function expectWarning() {
  const events = captureEvents()
  return (reason: string, step?: number, detail?: string) => {
    expect(events).toMatchObject([
      {
        event: 'archive.turn',
        channel: 'dashboard',
        outcome: 'unavailable',
        level: 'warn',
        steps: step ?? 0,
        webActions: [],
        repairAttempts: 0,
        repairReasons: [],
        durationMs: expect.any(Number),
        reason,
      },
    ])
    expect(events[0]?.detail).toBe(detail)
    expect(events[0]?.step).toBe(step)
    expect(JSON.stringify(events)).not.toMatch(/private|secret|https?:/u)
  }
}

it.each([
  [new BrokerError('upstream_http_5xx'), 1, 'provider_error', 'upstream_http_5xx'],
  [new BrokerError('stream_line_too_large'), 16, 'provider_error', 'stream_line_too_large'],
  [new BrokerError('stream_bytes_too_large'), 15, 'provider_error', 'stream_bytes_too_large'],
  [new BrokerError('broker_http_502'), 2, 'provider_error', 'broker_http_502'],
  [new BrokerError(secret), 1, 'provider_error', 'unknown'],
  [new Error(secret), 2, 'provider_error', 'unknown'],
  [timeout, 1, 'provider_error', 'broker_timeout'],
  [timedAbort, 2, 'provider_error', 'broker_timeout'],
  [abort, 1, 'provider_abort', undefined],
  [abort, 2, 'provider_abort', undefined],
  [undefined, 2, 'provider_error', 'decision_schema'],
] as const)(
  'logs only the provider classification and failing step %#',
  async (error, step, reason, detail) => {
    const check = expectWarning()
    const run = observed('dashboard', readReply)
    await expect(
      run({
        messages: [{ role: 'user', text: secret }],
        question: secret,
        scope: 'writing',
        start: Date.now(),
        multipart: false,
        check: async () => ({
          version: 'synthetic',
          scope: 'writing',
          rows: new Map(),
          web: { links: false, search: false },
          stillAuthorized: async () => true,
        }),
        infer: async ({ steps }) => {
          if (steps.length + 1 < step) return { call: 'a', name: 'browse_originals', input: {} }
          if (error) throw error
          return { answer: '' }
        },
      }),
    ).rejects.toThrow('Unverified citation')
    check(reason, step, detail)
  },
)

it('keeps non-provider rejections free of provider metadata', async () => {
  const check = expectWarning()
  const run = observed('dashboard', async () => withhold('anchor_missing'))
  await expect(run()).rejects.toThrow('Unverified citation')
  check('anchor_missing')
})

it('filters untrusted detail and invalid step numbers before logging', async () => {
  const check = expectWarning()
  const run = observed('dashboard', async () =>
    withhold('provider_error', { detail: secret, step: -1 }),
  )
  await expect(run()).rejects.toThrow('Unverified citation')
  check('provider_error', undefined, 'unknown')
})
it.each(['ok', 'unavailable'])(
  'collects only web diagnostics when the turn outcome is %s',
  async (outcome) => {
    const url = 'https://private.example/read?token=marker'
    const topic = 'synthetic gardens'
    const question = [secret, url, topic].join(' ')
    const grant = { links: true, search: true }
    const client = firecrawl('private-key', {
      resolve: async () => ['8.8.8.8'],
      request: async (address) =>
        String(address).endsWith('/scrape')
          ? Response.json({ success: true, data: { markdown: secret } })
          : Response.json({ code: 'SEARCH_ERROR', error: secret }, { status: 500 }),
    })!
    const events = captureEvents()
    const turn = observed(
      'telegram',
      readReply,
    )({
      messages: [{ role: 'user', text: question }],
      question,
      start: Date.now(),
      multipart: false,
      scope: 'writing',
      web: client.turn(question, grant, new AbortController().signal),
      check: async () => ({
        version: 'synthetic',
        scope: 'writing',
        rows: new Map(),
        web: grant,
        stillAuthorized: async () => true,
      }),
      infer: async ({ messages }) => {
        if (messages.length === 1) return { answer: JSON.stringify({ read_pasted_url: url }) }
        if (messages.length === 2) return { answer: JSON.stringify({ search_web: topic }) }
        if (outcome === 'unavailable') throw new Error(secret)
        return { answer: JSON.stringify({ external: 'Three plots.' }) }
      },
    })
    if (outcome === 'unavailable') await expect(turn).rejects.toThrow('Unverified citation')
    else await turn
    expect(events).toMatchObject([
      {
        event: 'archive.turn',
        channel: 'telegram',
        steps: 3,
        outcome,
        level: outcome === 'ok' ? 'info' : 'warn',
      },
    ])
    expect(events[0]?.webActions).toStrictEqual([
      { action: 'read_pasted_url', outcome: 'ok', durationMs: expect.any(Number) },
      {
        action: 'search_web',
        outcome: 'http_5xx',
        code: 'SEARCH_ERROR',
        durationMs: expect.any(Number),
      },
    ])
    expect(JSON.stringify(events)).not.toMatch(
      /https?:|private|synthetic|gardens|marker|token|secret|plots/iu,
    )
  },
)

it('keeps a synchronous failure on its HTTP event', async () => {
  const { handle, events } = captureRequests()
  const run = observeRequest('dashboard', async () => {
    enrichWideEvent({ archive: { action: 'ask' } })
    return withhold('identity_recheck')
  })
  await handle(new Request('http://localhost/api/archive/conversation'), async () => {
    await expect(run()).rejects.toThrow('Unverified citation')
    enrichWideEvent({ archive: { failed: true } })
    return new Response(null, { status: 409 })
  })
  expect(events).toMatchObject([
    {
      status: 409,
      archive: {
        route: 'conversation',
        channel: 'dashboard',
        action: 'ask',
        outcome: 'unavailable',
        reason: 'identity_recheck',
        failed: true,
      },
    },
  ])
  expect(events[0]).not.toHaveProperty('event')
})

it.each([
  ['draft_length', 'draft_length'],
  ['rendered_length', 'rendered_length'],
  [secret, 'unknown'],
])('sanitizes length diagnostics for both repair and logging %#', async (raw, detail) => {
  const check = expectWarning()
  const error = new ConversationError('length', raw)
  expect(JSON.stringify(error)).toBe(JSON.stringify({ reason: 'length', detail }))
  expect(repairableFailure(error)).toEqual({ reason: 'length', detail })
  const run = observed('dashboard', async () => {
    throw error
  })
  await expect(run()).rejects.toThrow('length')
  check('length', undefined, detail)
})

it('logs only allowlisted citation diagnostics', async () => {
  const check = expectWarning()
  const run = observed('dashboard', async () => withhold('claim_markup', { detail: 'markup_bidi' }))
  await expect(run()).rejects.toThrow('Unverified citation')
  check('claim_markup', undefined, 'markup_bidi')
})

it('limits repairs to recognized citation failures and typed length errors', () => {
  const classify = (reason: Parameters<typeof withhold>[0]) => {
    try {
      withhold(reason, { detail: secret })
    } catch (error) {
      return repairableFailure(error)
    }
  }
  for (const reason of repairableReasons) {
    if (reason === 'length') expect(classify(reason)).toBeUndefined()
    else expect(classify(reason)).toEqual({ reason, detail: 'unknown' })
  }
  for (const reason of [
    'passage_changed',
    'access',
    'restart',
    'limit',
    'timeout',
    'identity_recheck',
    'broker_inspect',
    'provider_abort',
    'provider_error',
    'tool_input',
  ] as const)
    expect(classify(reason)).toBeUndefined()
  for (const error of [
    new z.ZodError([]),
    new DOMException(secret, 'AbortError'),
    new Error(secret),
    { reason: 'claim_url' },
    new ConversationError('timeout'),
  ])
    expect(repairableFailure(error)).toBeUndefined()
})
