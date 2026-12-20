import { http, HttpResponse, type HttpResponseResolver } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, beforeEach } from 'vitest'

type VoyageRequest = {
  url: string
  authorization: string | null
  body: { input: string[]; model: string; input_type: string } & Record<string, unknown>
}

type QueuedStatus = { status: number; retryAfter?: number }

/** A 1024-d unit vector with `weight` at `position`. */
export const basis = (position: number, weight = 1) =>
  Array.from({ length: 1024 }, (_, index) => (index === position ? weight : 0))

/** Answers Voyage embeddings on its three base URLs and Payload telemetry for the calling test file, and fails any other outbound request. */
export const voyageNetwork = () => {
  const voyage = {
    requests: [] as VoyageRequest[],
    vectors: new Map<string, number[]>(),
    statuses: [] as QueuedStatus[],
    brokenBodies: 0,
    hold: undefined as (() => Promise<void>) | undefined,
    respond: undefined as ((input: string[]) => Record<string, unknown>) | undefined,
  }
  const embeddings: HttpResponseResolver = async ({ request }) => {
    const body = (await request.json()) as VoyageRequest['body']
    voyage.requests.push({
      url: request.url,
      authorization: request.headers.get('authorization'),
      body,
    })
    if (voyage.hold) await voyage.hold()
    if (voyage.brokenBodies > 0) {
      voyage.brokenBodies -= 1
      return new HttpResponse(
        new ReadableStream({
          start: (controller) => controller.error(new TypeError('terminated')),
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )
    }
    const queued = voyage.statuses.shift()
    if (queued) {
      return HttpResponse.json(
        { detail: `queued ${queued.status}` },
        {
          status: queued.status,
          headers:
            queued.retryAfter === undefined ? {} : { 'Retry-After': String(queued.retryAfter) },
        },
      )
    }
    if (voyage.respond) return HttpResponse.json(voyage.respond(body.input))
    return HttpResponse.json({
      object: 'list',
      data: body.input.map((text, index) => ({
        object: 'embedding',
        index,
        embedding: voyage.vectors.get(text) ?? basis(1023),
      })),
    })
  }
  const server = setupServer(
    http.post(
      'https://telemetry.payloadcms.com/events',
      () => new HttpResponse(null, { status: 204 }),
    ),
    http.post('https://api.voyageai.com/v1/embeddings', embeddings),
    http.post('https://ai.mongodb.com/v1/embeddings', embeddings),
    http.post('https://voyage.test/v1/embeddings', embeddings),
  )
  beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
  beforeEach(() => {
    voyage.requests = []
    voyage.vectors.clear()
    voyage.statuses = []
    voyage.brokenBodies = 0
    voyage.hold = undefined
    voyage.respond = undefined
  })
  afterAll(() => server.close())
  return voyage
}
