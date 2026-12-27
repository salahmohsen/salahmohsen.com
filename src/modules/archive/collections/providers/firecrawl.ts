import { lookup } from 'node:dns/promises'
import { z } from 'zod'
import type { WebAccessProvider } from '../../model/web-access'
import {
  guardedTurn,
  publicAddress,
  publicHost,
  safeErrorCode,
  type FirecrawlErrorOutcome,
  type TransportResult,
} from './firecrawl-policy'

const cost = z.number().nonnegative().optional()
const envelope = z.object({ success: z.literal(true), creditsCost: cost, creditsUsed: cost })
const health = envelope.extend({ data: z.object({ remainingCredits: z.number() }) })
const address = z.string().refine(publicHost)
const page = envelope.extend({
  data: z.object({
    markdown: z.string().trim().min(1),
    metadata: z
      .object({
        creditsCost: cost,
        creditsUsed: cost,
        statusCode: z.int().min(200).max(299).optional(),
        sourceURL: address.optional(),
        url: address.optional(),
      })
      .optional(),
  }),
})
const hit = z.object({
  url: address,
  title: z.string().trim().min(1),
  description: z.string().optional(),
})
const search = envelope.extend({ data: z.object({ web: z.array(hit).min(1) }) })

function clip(text: string, limit: number) {
  return text.slice(0, limit).replace(/\p{Cs}/gu, '')
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function extractCode(json: unknown) {
  if (!record(json)) return
  return safeErrorCode(json.code) ?? (record(json.data) ? safeErrorCode(json.data.code) : undefined)
}

function unavailable(detail: FirecrawlErrorOutcome, json?: unknown) {
  const code = extractCode(json)
  return { reason: 'unavailable', detail, ...(code ? { code } : {}) } as const
}

function emptyMarkdown(json: unknown) {
  if (!record(json) || json.success !== true || !record(json.data)) return false
  const { markdown } = json.data
  return (
    markdown === undefined ||
    markdown === null ||
    (typeof markdown === 'string' && !markdown.trim())
  )
}

function envelopeFailure(json: unknown) {
  if (!record(json)) return unavailable('schema_error')
  if (json.success === false) return unavailable('scrape_failed', json)
}

function scrapeCost(parsed: z.infer<typeof page>) {
  return (
    parsed.data.metadata?.creditsCost ??
    parsed.data.metadata?.creditsUsed ??
    parsed.creditsCost ??
    parsed.creditsUsed
  )
}

const scraped: (json: unknown) => TransportResult = (json) => {
  const failure = envelopeFailure(json)
  if (failure) return failure
  if (emptyMarkdown(json)) return unavailable('empty_markdown')
  const parsed = page.safeParse(json)
  if (!parsed.success) return unavailable('schema_error')
  return {
    content: clip(parsed.data.data.markdown, 12000),
    creditsCost: scrapeCost(parsed.data),
  }
}

const results: (json: unknown) => TransportResult = (json) => {
  const failure = envelopeFailure(json)
  if (failure) return failure
  const parsed = search.safeParse(json)
  if (!parsed.success) return unavailable('schema_error')
  const { data, creditsCost, creditsUsed } = parsed.data
  const items = data.web.slice(0, 5).map(({ title, description, url }) => ({
    host: publicHost(url),
    title: clip(title, 200),
    snippet: clip(description ?? '', 800),
  }))
  return { content: JSON.stringify(items), creditsCost: creditsCost ?? creditsUsed }
}

class ParseError extends Error {}

async function boundedJson(response: Response, limit = 2000000) {
  if (!response.body) throw new ParseError()
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      try {
        return JSON.parse(text + decoder.decode()) as unknown
      } catch {
        throw new ParseError()
      }
    }
    size += value.byteLength
    if (size > limit) {
      await reader.cancel()
      throw new ParseError()
    }
    text += decoder.decode(value, { stream: true })
  }
}

function httpOutcome(status: number) {
  if (status === 403) return 'http_403'
  if (status === 408) return 'http_408'
  if (status >= 500 && status <= 599) return 'http_5xx'
  if (status >= 400 && status <= 499) return 'http_4xx'
  return 'schema_error'
}

async function httpFailure(response: Response, signal: AbortSignal) {
  const json = await boundedJson(response, 65536).catch((error: unknown) => {
    if (signal.aborted) throw error
    return undefined
  })
  return unavailable(httpOutcome(response.status), json)
}

const resolveHost = async (host: string) =>
  (await lookup(host, { all: true })).map((item) => item.address)
type Network = { request: typeof fetch; resolve: typeof resolveHost }

async function reachable(url: string, resolve: Network['resolve'], signal: AbortSignal) {
  const host = publicHost(url)
  if (!host) return false
  const addresses = await Promise.race([
    resolve(host),
    new Promise<string[]>((done) => {
      signal.addEventListener('abort', () => done([]), { once: true })
    }),
  ])
  return addresses.length > 0 && addresses.every(publicAddress)
}

function transportFailure(signal: AbortSignal, error: unknown) {
  const cause = signal.aborted ? signal.reason : error
  if (cause instanceof Error && cause.name === 'TimeoutError') return { reason: 'timeout' } as const
  if (!signal.aborted && error instanceof ParseError) return unavailable('schema_error')
  return unavailable('network_error')
}

type CallResult =
  | { data: unknown }
  | { reason: 'credits_exhausted' | 'rate_limited' }
  | ReturnType<typeof unavailable>

export function firecrawl(
  key?: string,
  network: Network = { request: fetch, resolve: resolveHost },
) {
  if (!key?.trim()) return
  const call: (path: string, signal: AbortSignal, body?: object) => Promise<CallResult> = async (
    path,
    signal,
    body,
  ) => {
    const response = await network.request('https://api.firecrawl.dev/v2/' + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
      signal,
      redirect: 'error',
      cache: 'no-store',
    })
    if (response.status === 402) return { reason: 'credits_exhausted' } as const
    if (response.status === 429) return { reason: 'rate_limited' } as const
    if (!response.ok) return httpFailure(response, signal)
    return { data: await boundedJson(response) }
  }
  const provider: WebAccessProvider = {
    async checkHealth() {
      try {
        const result = await call('team/credit-usage', AbortSignal.timeout(10000))
        if ('reason' in result) return result.reason
        return health.parse(result.data).data.remainingCredits > 0
          ? 'connected'
          : 'credits_exhausted'
      } catch {
        return 'unavailable'
      }
    },
    turn: guardedTurn(async (body, abort) => {
      const signal = AbortSignal.any([abort, AbortSignal.timeout(20000)])
      try {
        signal.throwIfAborted()
        if ('url' in body) {
          const allowed = await reachable(body.url, network.resolve, signal)
          signal.throwIfAborted()
          if (!allowed) return { reason: 'blocked' }
          const result = await call('scrape', signal, {
            ...body,
            formats: ['markdown'],
            onlyMainContent: true,
            timeout: 18000,
          })
          return 'reason' in result ? result : scraped(result.data)
        }
        const result = await call('search', signal, { ...body, limit: 5, sources: ['web'] })
        return 'reason' in result ? result : results(result.data)
      } catch (error) {
        return transportFailure(signal, error)
      }
    }),
  }
  return provider
}
