import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { getPayload, handleEndpoints, type Payload, type SanitizedConfig } from 'payload'
import { afterAll, beforeAll, onTestFinished } from 'vitest'

import config from '@/payload.config'
import type { Entry } from '@/payload-types'
import { plainTextToLexical } from '@/modules/archive/model/entry-text'

type CollectionSlug = Parameters<Payload['delete']>[0]['collection']

type ToolResult<Out> = { isError: boolean; text: string; data: Out }

const cleanupOrder = [
  'life-events',
  'claims',
  // WARNING: Scoring can recreate tagged seeds until their claims are gone.
  'creative-seeds',
  'entries',
  'sources',
  'people',
] as const

const titleKey = {
  'creative-seeds': 'workingQuestion',
  'life-events': 'title',
  claims: 'statement',
  entries: 'title',
  sources: 'title',
  people: 'name',
} as const

/** Starts one agent with an API key against the real database and exposes `callTool` for `/api/mcp`; deletes everything tagged with `tag` afterwards. */
export const archiveMcp = (options: { scopedReader?: boolean } = {}) => {
  const harness = {
    tag: randomUUID(),
    payload: undefined as unknown as Payload,
    sanitized: undefined as unknown as SanitizedConfig,
    agentId: 0,
    agentKey: randomUUID(),
  }

  const reader = (body: unknown, headers: Record<string, string> = {}) =>
    handleEndpoints({
      config: harness.sanitized,
      request: new Request('http://localhost/api/mcp', {
        method: 'POST',
        headers: {
          ...headers,
          Accept: 'application/json, text/event-stream',
          'Content-Type': 'application/json',
          Authorization: `agents API-Key ${harness.agentKey}`,
        },
        body: JSON.stringify(body),
      }),
    })

  const post = async (body: unknown, headers?: Record<string, string>) =>
    (await reader(body, headers)).json()

  const outcomeOf = <Out extends object>(result: {
    isError?: boolean
    structuredContent?: object
    content: Array<{ text: string }>
  }) => {
    const data = (result.structuredContent ?? {}) as Out
    const outcome: ToolResult<Out> = {
      isError: result.isError === true,
      text: result.content[0]?.text ?? '',
      data,
    }
    return outcome
  }

  const callTool = async <Out extends object = Record<string, unknown>>(
    name: string,
    args: Record<string, unknown> = {},
  ) => {
    const { result } = await post({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    })
    return outcomeOf<Out>(result)
  }

  const callBatch = async <Out extends object = Record<string, unknown>>(
    calls: ReadonlyArray<{ name: string; args: Record<string, unknown> }>,
  ) => {
    const responses: Array<{ id: number; result: Parameters<typeof outcomeOf>[0] }> = await post(
      calls.map(({ name, args }, index) => ({
        jsonrpc: '2.0',
        id: index + 1,
        method: 'tools/call',
        params: { name, arguments: args },
      })),
    )
    return calls.map((_call, index) => {
      const response = responses.find(({ id }) => id === index + 1)
      if (!response) throw new Error(`No batch response for call ${index + 1}`)
      return outcomeOf<Out>(response.result)
    })
  }

  const make = async (collection: CollectionSlug, data: Record<string, unknown>) => {
    const doc = await harness.payload.create({
      collection,
      data: data as never,
      overrideAccess: true,
      depth: 0,
    })
    return { id: doc.id as number }
  }

  const entry = async (text: string, extra: Record<string, unknown> = {}) => {
    const { id } = await make('entries', {
      title: `entry ${harness.tag}`,
      kind: 'diary',
      body: plainTextToLexical(text),
      ...extra,
    })
    const doc = await harness.payload.findByID({
      collection: 'entries',
      id,
      overrideAccess: true,
      depth: 0,
    })
    return { id, fingerprint: doc.processing?.contentFingerprint ?? '' }
  }

  const setEmbedding = (claimId: number, vector: readonly number[]) =>
    harness.payload.db.drizzle.execute(
      sql`UPDATE claims SET embedding = ${JSON.stringify(vector)}::vector WHERE id = ${claimId}`,
    )

  const trash = (entryId: number) =>
    harness.payload.db.drizzle.execute(
      sql`UPDATE entries SET deleted_at = now() WHERE id = ${entryId}`,
    )

  const count = async (collection: CollectionSlug, where: Record<string, unknown>) =>
    (
      await harness.payload.count({
        collection,
        where: where as never,
        overrideAccess: true,
        trash: true,
      })
    ).totalDocs

  beforeAll(async () => {
    harness.sanitized = await config
    harness.payload = await getPayload({ config })
    const agent = await harness.payload.create({
      collection: 'agents',
      data: { name: `agent-${harness.tag}`, apiKey: harness.agentKey, ...options },
      overrideAccess: true,
    })
    harness.agentId = agent.id
  })

  afterAll(async () => {
    const { payload, tag } = harness
    const remove = async (collection: CollectionSlug, where: Record<string, unknown>) => {
      const { docs } = await payload.find({
        collection,
        where: where as never,
        pagination: false,
        depth: 0,
        trash: true,
        overrideAccess: true,
      })
      for (const { id } of docs) {
        await payload.delete({ collection, id, overrideAccess: true, trash: true })
      }
    }
    for (const collection of cleanupOrder) {
      await remove(collection, { [titleKey[collection]]: { contains: tag } })
    }
    await payload.delete({ collection: 'agents', id: harness.agentId, overrideAccess: true })
  })

  return Object.assign(harness, {
    async isolateSeedScoring() {
      // WARNING: Archive-wide scoring can link another fixture's seeds to the agent deleted at teardown.
      const connection = await harness.payload.db.pool.connect()
      onTestFinished(() => connection.release(true))
      await connection.query("SELECT pg_advisory_lock(hashtext('test.score_creative_seeds'))")
    },
    rewrite: (id: number, text: string) =>
      harness.payload.update({
        collection: 'entries',
        id,
        data: { body: plainTextToLexical(text) as Entry['body'] },
        overrideAccess: true,
      }),
    reader,
    post,
    callTool,
    callBatch,
    make,
    entry,
    setEmbedding,
    trash,
    count,
  })
}
