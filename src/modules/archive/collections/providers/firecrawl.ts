import { lookup } from 'node:dns/promises'
import { z } from 'zod'
import type { WebAccessProvider } from '../../model/web-access'
import { guardedTurn, publicAddress, publicHost } from './firecrawl-policy'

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

function scraped(json: unknown) {
  const { data, creditsCost, creditsUsed } = page.parse(json)
  return {
    content: clip(data.markdown, 12000),
    creditsCost:
      data.metadata?.creditsCost ?? data.metadata?.creditsUsed ?? creditsCost ?? creditsUsed,
  }
}

function results(json: unknown) {
  const { data, creditsCost, creditsUsed } = search.parse(json)
  const items = data.web.slice(0, 5).map(({ title, description, url }) => ({
    host: publicHost(url),
    title: clip(title, 200),
    snippet: clip(description ?? '', 800),
  }))
  return { content: JSON.stringify(items), creditsCost: creditsCost ?? creditsUsed }
}

async function boundedJson(response: Response) {
  if (!response.body) throw new Error('unavailable')
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return JSON.parse(text + decoder.decode()) as unknown
    size += value.byteLength
    if (size > 2000000) {
      await reader.cancel()
      throw new Error('oversized')
    }
    text += decoder.decode(value, { stream: true })
  }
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

export function firecrawl(
  key?: string,
  network: Network = { request: fetch, resolve: resolveHost },
) {
  if (!key?.trim()) return
  const call = async (path: string, signal: AbortSignal, body?: object) => {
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
    if (!response.ok) throw new Error('unavailable')
    return { data: await boundedJson(response) }
  }
  const provider: WebAccessProvider = {
    async checkHealth() {
      try {
        const result = await call('team/credit-usage', AbortSignal.timeout(10000))
        if (result.reason) return result.reason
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
          return result.reason ? result : scraped(result.data)
        }
        const result = await call('search', signal, { ...body, limit: 5, sources: ['web'] })
        return result.reason ? result : results(result.data)
      } catch (error) {
        const cause = signal.aborted ? signal.reason : error
        return {
          reason:
            cause instanceof Error && cause.name === 'TimeoutError' ? 'timeout' : 'unavailable',
        }
      }
    }),
  }
  return provider
}
