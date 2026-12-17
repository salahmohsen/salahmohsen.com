import { describe, expect, it } from 'vitest'

import { basis, voyageNetwork } from '../../../../../test/voyage.test-utils'
import { VoyageError, voyageEmbedder } from './voyage'

const voyage = voyageNetwork()
const embed = voyageEmbedder({ apiKey: 'pa-test-key' })

describe('voyageEmbedder', () => {
  it('posts the exact request and returns the vectors in input order', async () => {
    voyage.vectors.set('one', basis(1))
    voyage.vectors.set('two', basis(2))
    const vectors = await embed(['one', 'two'], 'document')
    expect(vectors).toEqual([basis(1), basis(2)])
    expect(voyage.requests).toEqual([
      {
        url: 'https://api.voyageai.com/v1/embeddings',
        authorization: 'Bearer pa-test-key',
        body: {
          input: ['one', 'two'],
          model: 'voyage-4-large',
          input_type: 'document',
          output_dimension: 1024,
          output_dtype: 'float',
        },
      },
    ])
  })

  it('routes al- keys to Atlas and lets baseUrl win', async () => {
    await voyageEmbedder({ apiKey: 'al-test-key' })(['x'], 'query')
    await voyageEmbedder({ apiKey: 'al-test-key', baseUrl: 'https://voyage.test/v1' })(
      ['x'],
      'query',
    )
    expect(voyage.requests.map(({ url }) => url)).toEqual([
      'https://ai.mongodb.com/v1/embeddings',
      'https://voyage.test/v1/embeddings',
    ])
  })

  it('falls back to key-prefix routing for an empty baseUrl', async () => {
    await voyageEmbedder({ apiKey: 'al-test-key', baseUrl: '' })(['x'], 'query')
    await voyageEmbedder({ apiKey: 'pa-test-key', baseUrl: '' })(['x'], 'query')
    expect(voyage.requests.map(({ url }) => url)).toEqual([
      'https://ai.mongodb.com/v1/embeddings',
      'https://api.voyageai.com/v1/embeddings',
    ])
  })

  it('fails at once when Retry-After is longer than the wait budget', async () => {
    voyage.statuses = [{ status: 429, retryAfter: 60 }]
    await expect(embed(['x'], 'query')).rejects.toMatchObject({
      code: 'request-failed',
      status: 429,
    })
    expect(voyage.requests).toHaveLength(1)
  })

  it('classifies a body read failure as request-failed after retrying', async () => {
    voyage.brokenBodies = 3
    await expect(embed(['x'], 'query')).rejects.toMatchObject({ code: 'request-failed' })
    expect(voyage.requests).toHaveLength(3)
  })

  it('classifies an unparseable success body as malformed-response', async () => {
    voyage.respond = () => ({})
    await expect(embed(['x'], 'query')).rejects.toMatchObject({ code: 'malformed-response' })
  })

  it('retries a 429 once the server allows it', async () => {
    voyage.statuses = [{ status: 429, retryAfter: 0 }]
    await expect(embed(['x'], 'query')).resolves.toHaveLength(1)
    expect(voyage.requests).toHaveLength(2)
  })

  it('gives up after three attempts on repeated 503', async () => {
    voyage.statuses = [503, 503, 503].map((status) => ({ status, retryAfter: 0 }))
    await expect(embed(['x'], 'query')).rejects.toMatchObject({
      code: 'request-failed',
      status: 503,
    })
    expect(voyage.requests).toHaveLength(3)
  })

  it.each([400, 401])('does not retry a %s', async (status) => {
    voyage.statuses = [{ status }]
    const failure = await embed(['x'], 'query').catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(VoyageError)
    expect(failure).toMatchObject({
      code: 'request-failed',
      status,
      message: `queued ${status}`,
    })
    expect(String((failure as Error).message)).not.toContain('pa-test-key')
    expect(voyage.requests).toHaveLength(1)
  })

  it('reorders shuffled indices', async () => {
    voyage.respond = () => ({
      data: [
        { index: 1, embedding: basis(1) },
        { index: 0, embedding: basis(0) },
      ],
    })
    await expect(embed(['a', 'b'], 'query')).resolves.toEqual([basis(0), basis(1)])
  })

  it.each([
    ['a short vector', { data: [{ index: 0, embedding: basis(0).slice(0, 1023) }] }],
    ['a null element', { data: [{ index: 0, embedding: [...basis(0).slice(0, 1023), null] }] }],
    ['a missing index', { data: [{ embedding: basis(0) }] }],
    ['a length mismatch', { data: [] }],
    [
      'a repeated index',
      {
        data: [
          { index: 0, embedding: basis(0) },
          { index: 0, embedding: basis(1) },
        ],
      },
    ],
  ])('rejects %s', async (_name, response) => {
    voyage.respond = () => response
    await expect(embed(['a'], 'query')).rejects.toMatchObject({ code: 'malformed-response' })
  })

  it('is not configured without a key and sends nothing', async () => {
    await expect(voyageEmbedder({})(['x'], 'query')).rejects.toMatchObject({
      code: 'not-configured',
    })
    await expect(voyageEmbedder({ apiKey: '' })(['x'], 'query')).rejects.toMatchObject({
      code: 'not-configured',
    })
    expect(voyage.requests).toHaveLength(0)
  })

  it('sends nothing for no texts', async () => {
    await expect(embed([], 'document')).resolves.toEqual([])
    expect(voyage.requests).toHaveLength(0)
  })
})
