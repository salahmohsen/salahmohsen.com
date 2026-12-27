import { randomUUID } from 'node:crypto'
import { it, expect, vi, onTestFinished } from 'vitest'
import { firecrawl } from './firecrawl'

const url = 'https://x.com/example/status/123?lang=ar'
const query = 'solar research'
const all = { links: true, search: true }
const signal = new AbortController().signal
function provider(reply: () => Response, addresses = ['93.184.216.34']) {
  const calls: unknown[] = []
  const key = randomUUID()
  const client = firecrawl(key, {
    resolve: async () => addresses,
    request: async (address, init) => {
      const headers = new Headers(init?.headers)
      calls.push({
        address,
        authenticated: headers.get('Authorization') === 'Bearer ' + key,
        redirect: init?.redirect,
        body: init?.body && JSON.parse(String(init.body)),
      })
      return reply()
    },
  })!
  return { client, calls, turn: client.turn(url + ' ' + query, all, signal) }
}

it('logs only the operation, fixed outcome and elapsed milliseconds for each action', async () => {
  const log = vi.spyOn(console, 'info')
  onTestFinished(() => log.mockRestore())
  const body = 'synthetic private response'
  const page = provider(() => Response.json({ success: true, data: { markdown: body } }))
  await page.turn.readPastedUrl!(url)
  await page.turn.readPastedUrl!(url + '/changed')
  for (const status of [402, 429, 500]) {
    await provider(() => new Response(body, { status })).turn.searchWeb!(query)
  }
  const timeout = AbortSignal.abort(new DOMException(body, 'TimeoutError'))
  await page.client.turn(url, all, timeout).readPastedUrl!(url)
  expect(log.mock.calls).toEqual([
    [expect.stringMatching(/^\[archive-web\] action=read_pasted_url outcome=ok durationMs=\d+$/u)],
    [
      expect.stringMatching(
        /^\[archive-web\] action=read_pasted_url outcome=blocked durationMs=\d+$/u,
      ),
    ],
    [expect.stringMatching(/^\[archive-web\] action=search_web outcome=http_402 durationMs=\d+$/u)],
    [expect.stringMatching(/^\[archive-web\] action=search_web outcome=http_429 durationMs=\d+$/u)],
    [expect.stringMatching(/^\[archive-web\] action=search_web outcome=http_5xx durationMs=\d+$/u)],
    [
      expect.stringMatching(
        /^\[archive-web\] action=read_pasted_url outcome=timeout durationMs=\d+$/u,
      ),
    ],
  ])
})

it('boots without a credential and only checks credit status on request', async () => {
  expect(firecrawl()).toBeUndefined()
  expect(firecrawl('  ')).toBeUndefined()
  const { client, calls } = provider(() =>
    Response.json({ success: true, data: { remainingCredits: 2 } }),
  )
  expect(calls).toHaveLength(0)
  expect(await client.checkHealth()).toBe('connected')
  expect(calls).toEqual([
    {
      address: 'https://api.firecrawl.dev/v2/team/credit-usage',
      authenticated: true,
      redirect: 'error',
    },
  ])
})

it.each([
  'ftp://public.example',
  'file:///etc/hosts',
  'data:text/plain,hi',
  'javascript:https://example.org',
  'https://user:pass@example.org',
  'https://@example.org',
  'http://localhost',
  'http://a.localhost.',
  'http://127.9.2.1',
  'https://127.1',
  'http://2130706433',
  'http://0x7f000001',
  'http://0.0.0.0',
  'http://10.3.2.1',
  'http://172.16.1.1',
  'https://172.31.255.255',
  'http://192.168.0.1',
  'https://100.64.0.1',
  'https://100.127.255.255',
  'http://169.254.169.254',
  'http://[::1]',
  'https://[::ffff:7f00:1]',
  'http://[fe80::2]',
  'http://[fc00::1]',
  'https://[fd12::1]',
  'http://device.local',
  'https://box.internal',
  'http://thing.ts.net',
  'https://salahmohsen.com',
  'https://admin.SalahMohsen.COM./admin',
  'https://box',
  'https://x.com:8080',
])('never exposes a reader for %s', (value) => {
  const { client } = provider(() => Response.error())
  expect(client.turn(value, all, signal).readPastedUrl).toBeUndefined()
})

it('rejects mixed private DNS answers before sending', async () => {
  const { turn, calls } = provider(() => Response.error(), ['8.8.8.8', '10.10.10.1'])
  expect(await turn.readPastedUrl!(url)).toEqual({ reason: 'blocked' })
  expect(calls).toHaveLength(0)
})

it('uses the exact pasted string and truncates without splitting a code point', async () => {
  const markdown = 'س'.repeat(11999) + '🌻extra'
  const { turn, calls, client } = provider(() =>
    Response.json({
      success: true,
      creditsCost: 5,
      creditsUsed: 6,
      data: { markdown, metadata: { creditsCost: 1, creditsUsed: 2 } },
    }),
  )
  for (const value of [url + '&q=more', 'https://other.example/path', url.split('?')[0]!]) {
    expect(await turn.readPastedUrl!(value)).toEqual({ reason: 'blocked' })
  }
  expect(client.turn(query, all, signal).readPastedUrl).toBeUndefined()
  expect(client.turn(url, { ...all, links: false }, signal).readPastedUrl).toBeUndefined()
  expect(await turn.readPastedUrl!(url)).toEqual({ content: 'س'.repeat(11999), creditsCost: 1 })
  await turn.readPastedUrl!(url)
  expect(await turn.readPastedUrl!(url)).toEqual({ reason: 'budget' })
  expect(calls).toHaveLength(2)
  expect(calls[0]).toMatchObject({
    address: 'https://api.firecrawl.dev/v2/scrape',
    authenticated: true,
    redirect: 'error',
    body: { url, formats: ['markdown'] },
  })
})

it('restricts searches to short current public topics and returns five bounded snippets', async () => {
  const web = Array.from({ length: 8 }, (_, i) => ({
    url,
    title: 'Title ' + i,
    description: 'x'.repeat(900),
  }))
  const { turn, calls, client } = provider(() =>
    Response.json({ success: true, data: { web }, creditsUsed: 2 }),
  )
  expect(client.turn(query, { ...all, search: false }, signal).searchWeb).toBeUndefined()
  for (const input of [
    'copied archive words',
    url,
    'lang',
    'solar\nresearch',
    'a'.repeat(201),
    'my diary',
    'one@example.org',
  ]) {
    const tools = client.turn(url + ' my diary ' + 'a'.repeat(201), all, signal)
    expect(await tools.searchWeb!(input)).toEqual({ reason: 'blocked' })
  }
  const result = await turn.searchWeb!(query)
  if (!('content' in result)) throw new Error('missing results')
  expect(JSON.parse(result.content)).toHaveLength(5)
  expect(result.content).not.toContain('x'.repeat(801))
  expect(result.creditsCost).toBe(2)
  await turn.searchWeb!(query)
  expect(await turn.searchWeb!(query)).toEqual({ reason: 'budget' })
  expect(calls).toHaveLength(2)
  expect(calls[0]).toMatchObject({
    address: 'https://api.firecrawl.dev/v2/search',
    body: { query, limit: 5 },
  })
})

it.each([
  [402, 'credits_exhausted'],
  [429, 'rate_limited'],
] as const)('stops both tools after HTTP %i', async (status, reason) => {
  const { turn, calls } = provider(() => new Response('untrusted response', { status }))
  expect(await turn.searchWeb!(query)).toEqual({ reason })
  expect(await turn.readPastedUrl!(url)).toEqual({ reason })
  expect(calls).toHaveLength(1)
})

it.each([
  { success: false, data: { markdown: 'private' } },
  { success: true, data: { markdown: 'private', metadata: { url: 'http://localhost' } } },
  { success: true, data: { markdown: 42 } },
  { success: true, data: { markdown: 'x'.repeat(2000001) } },
])('withholds invalid upstream data %#', async (body) => {
  const { turn } = provider(() => Response.json(body))
  expect(await turn.readPastedUrl!(url)).toEqual({ reason: 'unavailable' })
})

const privateBody = 'secret content https://private.invalid/'
const failedStream = () =>
  new Response(
    new ReadableStream({
      start(controller) {
        controller.error(new Error(privateBody))
      },
    }),
  )

it.each([
  [() => new Response(privateBody, { status: 403 }), 'http_403'],
  [() => new Response(privateBody, { status: 408 }), 'http_408'],
  [() => new Response(privateBody, { status: 422 }), 'http_4xx'],
  [
    () => Response.json({ code: 'SCRAPE_ALL_ENGINES_FAILED', error: privateBody }, { status: 500 }),
    'http_5xx code=SCRAPE_ALL_ENGINES_FAILED',
  ],
  [
    () => Response.json({ success: false, data: { code: 'SCRAPE_TIMEOUT' }, error: privateBody }),
    'scrape_failed code=SCRAPE_TIMEOUT',
  ],
  [() => Response.json({ success: true, data: {} }), 'empty_markdown'],
  [() => Response.json({ success: true, data: { markdown: null } }), 'empty_markdown'],
  [() => Response.json({ success: true, data: { markdown: '  ' } }), 'empty_markdown'],
  [failedStream, 'network_error'],
  [() => new Response(privateBody), 'schema_error'],
  [() => new Response(null), 'schema_error'],
  [() => Response.json({ success: true, data: { markdown: 17 } }), 'schema_error'],
  [() => Response.json({ success: true, data: { markdown: 'x'.repeat(2000001) } }), 'schema_error'],
  [
    () => Response.json({ code: 'SCRAPE_TIMEOUT', error: 'x'.repeat(65536) }, { status: 500 }),
    'http_5xx',
  ],
] as const)('keeps diagnostic metadata out of scraped results %#', async (reply, outcome) => {
  const log = vi.spyOn(console, 'info')
  onTestFinished(() => log.mockRestore())
  const result = await provider(reply).turn.readPastedUrl!(url)
  expect(result).toStrictEqual({ reason: 'unavailable' })
  const line = new RegExp(
    '^\\[archive-web\\] action=read_pasted_url outcome=' + outcome + ' durationMs=\\d+$',
  )
  expect(log.mock.calls).toEqual([[expect.stringMatching(line)]])
})

it.each([
  'lowercase',
  'A'.repeat(49),
  privateBody,
  'BAD\nCODE',
  'X-Y',
  123,
  null,
  'SECRET_TOKEN_123',
  '9876543210',
  'OWNER_PRIVATE_NAME',
])('drops unsafe search failure codes %#', async (code) => {
  const log = vi.spyOn(console, 'info')
  onTestFinished(() => log.mockRestore())
  for (const body of [
    { success: false, code, error: privateBody },
    { success: false, data: { code }, error: privateBody },
  ]) {
    const { turn } = provider(() => Response.json(body))
    expect(await turn.searchWeb!(query)).toStrictEqual({ reason: 'unavailable' })
  }
  const line = /^\[archive-web\] action=search_web outcome=scrape_failed durationMs=\d+$/u
  expect(log.mock.calls).toEqual([[expect.stringMatching(line)], [expect.stringMatching(line)]])
})

it('propagates a timeout abort raised while reading a non-OK error body', async () => {
  const log = vi.spyOn(console, 'info')
  onTestFinished(() => log.mockRestore())
  const controller = new AbortController()
  const client = firecrawl(randomUUID(), {
    resolve: async () => ['93.184.216.34'],
    request: async () =>
      new Response(
        new ReadableStream({
          pull() {
            controller.abort(new DOMException(privateBody, 'TimeoutError'))
            return Promise.reject(controller.signal.reason)
          },
        }),
        { status: 500 },
      ),
  })!
  const result = await client.turn(url, all, controller.signal).readPastedUrl!(url)
  expect(result).toStrictEqual({ reason: 'timeout' })
  expect(log.mock.calls).toEqual([
    [
      expect.stringMatching(
        /^\[archive-web\] action=read_pasted_url outcome=timeout durationMs=\d+$/u,
      ),
    ],
  ])
})
