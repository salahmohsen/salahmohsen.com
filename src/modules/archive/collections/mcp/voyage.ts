import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'

import { claimEmbeddingDimensions, claimEmbeddingModel } from '../../model/claim-embedding'

export type VoyageConfig = { apiKey?: string; baseUrl?: string }

type VoyageErrorCode = 'not-configured' | 'request-failed' | 'malformed-response'

/** A failed embedding request; `message` never contains the API key. */
export class VoyageError extends Error {
  constructor(
    readonly code: VoyageErrorCode,
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = 'VoyageError'
  }
}

const maxAttempts = 3
const backoffMs = [500, 2000]
const maxRetryAfterSeconds = 5
const atlasBaseUrl = 'https://ai.mongodb.com/v1'
const voyageBaseUrl = 'https://api.voyageai.com/v1'

const embeddingsResponse = z.object({
  data: z.array(z.object({ index: z.number().int().min(0), embedding: z.array(z.number()) })),
})

const retryAfterSeconds = (response: Response) => {
  const seconds = Number.parseInt(response.headers.get('retry-after') ?? '', 10)
  return Number.isNaN(seconds) ? undefined : Math.max(seconds, 0)
}

const retryable = (status: number, retryAfter: number | undefined) =>
  (status === 429 || status >= 500) && (retryAfter ?? 0) <= maxRetryAfterSeconds

const parsedBody = (response: Response) =>
  response.json().catch((error: unknown) => {
    if (error instanceof SyntaxError) return undefined
    throw error
  })

const failureMessage = async (response: Response) => {
  const body: unknown = await response.json().catch(() => undefined)
  const detail = typeof body === 'object' && body !== null && 'detail' in body ? body.detail : null
  return typeof detail === 'string'
    ? detail.slice(0, 300)
    : `Voyage request failed with status ${response.status}`
}

const attempt = async (url: string, apiKey: string, body: string) => {
  try {
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(20_000),
    })
    if (response.ok) return { json: await parsedBody(response) }
    const retryAfter = retryAfterSeconds(response)
    return {
      retry: retryable(response.status, retryAfter),
      status: response.status,
      message: await failureMessage(response),
      retryAfter,
    }
  } catch (error) {
    const timedOut = error instanceof DOMException && error.name === 'TimeoutError'
    if (error instanceof TypeError || timedOut) return { retry: true }
    throw error
  }
}

type Attempt = Awaited<ReturnType<typeof attempt>>

const vectorsOf = (json: unknown, expected: number) => {
  const parsed = embeddingsResponse.safeParse(json)
  const data = parsed.success ? parsed.data.data.toSorted((a, b) => a.index - b.index) : []
  const valid =
    parsed.success &&
    data.length === expected &&
    data.every(
      ({ index, embedding }, position) =>
        index === position && embedding.length === claimEmbeddingDimensions,
    )
  if (!valid) throw new VoyageError('malformed-response', 'Voyage returned malformed embeddings')
  return data.map(({ embedding }) => embedding)
}

const baseUrlOf = ({ apiKey = '', baseUrl = '' }: VoyageConfig) => {
  if (baseUrl !== '') return baseUrl
  return apiKey.startsWith('al-') ? atlasBaseUrl : voyageBaseUrl
}

const requestBody = (texts: string[], inputType: 'document' | 'query') =>
  JSON.stringify({
    input: texts,
    model: claimEmbeddingModel,
    input_type: inputType,
    output_dimension: claimEmbeddingDimensions,
    output_dtype: 'float',
  })

const retryDelayMs = (retryAfter: number | undefined, tries: number) =>
  retryAfter === undefined ? (backoffMs[tries] ?? 0) : retryAfter * 1000

/** Returns `embed(texts, inputType)`: one finite 1024-d vector per text, in input order; retries 429, 5xx and network errors up to three attempts. */
export const voyageEmbedder =
  (config: VoyageConfig, attempts: 1 | typeof maxAttempts = maxAttempts) =>
  async (texts: string[], inputType: 'document' | 'query') => {
    if (texts.length === 0) return []
    if (!config.apiKey) throw new VoyageError('not-configured', 'VOYAGE_API_KEY is not set')
    const url = `${baseUrlOf(config)}/embeddings`
    const body = requestBody(texts, inputType)
    let last: Exclude<Attempt, { json: unknown }> = { retry: true }
    for (let tries = 0; tries < attempts; tries++) {
      const result = await attempt(url, config.apiKey, body)
      if ('json' in result) return vectorsOf(result.json, texts.length)
      if (!result.retry) {
        throw new VoyageError(
          'request-failed',
          result.message ?? 'Voyage request failed',
          result.status,
        )
      }
      last = result
      if (tries < attempts - 1) await sleep(retryDelayMs(result.retryAfter, tries))
    }
    throw new VoyageError('request-failed', 'Voyage request failed after retries', last.status)
  }

/** An embedder returned by `voyageEmbedder`. */
export type Embedder = ReturnType<typeof voyageEmbedder>
