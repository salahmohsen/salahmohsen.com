import { randomUUID } from 'node:crypto'
import { expect, type APIRequestContext } from '@playwright/test'
import type { Payload } from 'payload'
import type { Entry } from '../../src/payload-types.js'
import { plainTextToLexical } from '../../src/modules/archive/model/entry-text.js'
import type { Discovery } from '../../src/modules/archive/model/discovery.js'

const origin = 'http://localhost:3000'
export async function ownerPost(owner: APIRequestContext, data: object, endpoint = 'discoveries') {
  const response = await owner.post(origin + '/api/archive/' + endpoint, {
    headers: { Origin: origin },
    data,
  })
  expect(response.status()).toBe(200)
  return response.json()
}

async function invoke(client: APIRequestContext, key: string, name: string, args: object) {
  const response = await client.post(origin + '/api/mcp', {
    headers: {
      Authorization: 'agents API-Key ' + key,
      Accept: 'application/json, text/event-stream',
    },
    data: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } },
  })
  expect(response.status()).toBe(200)
  const { result } = await response.json()
  expect(result.isError).not.toBe(true)
  return result.structuredContent
}

export const passages = [
  '🔔 رنّ الجرس بعد ما اتقفل الباب.',
  'Perhaps the bell marks the end of the scene.',
]
export async function suggest(
  payload: Payload,
  owner: APIRequestContext,
  client: APIRequestContext,
  tag: string,
) {
  const key = randomUUID()
  const agent = await payload.create({
    overrideAccess: true,
    collection: 'agents',
    data: { name: 'Reader ' + tag, apiKey: key, scopedReader: true },
  })
  const evidence = []
  for (const [i, excerpt] of passages.entries()) {
    const { id } = await payload.create({
      overrideAccess: true,
      collection: 'entries',
      data: {
        title: (i ? 'Stage directions' : 'المشهد الأول') + ' ' + tag,
        kind: 'diary',
        occurredAt: '2026-03-0' + (i + 1),
        writtenAt: '2026-03-0' + (i + 2),
        body: plainTextToLexical(excerpt) as Entry['body'],
      },
    })
    evidence.push({
      entryId: id,
      start: 0,
      end: Array.from(excerpt).length,
      excerpt,
      role: 'support',
      stance: i ? 'hunch' : 'assert',
    })
  }
  const entryIds = evidence.map(({ entryId }) => entryId)
  const { run } = await ownerPost(
    owner,
    { action: 'invite', mode: 'discover', agentId: agent.id, entryIds },
    'invitation',
  )
  for (const [i, entryId] of entryIds.entries()) {
    const read = await invoke(client, key, 'reread_original', { run, entryId })
    expect(read.passage).toBe(passages[i])
  }
  const offer = {
    title: 'جرس المسرح · The stage bell ' + tag,
    model: 'Synthetic fixture',
    chronology: 'contrast',
    reading: 'The bell might mark a scene change.',
    whyNow: 'Both passages mention a bell.',
    alternative: 'ممكن يكون صوت من الشارع.',
    objection: 'Only one passage mentions a scene.',
    gap: 'The script is missing.',
    overturn: 'A sound cue in the middle of the scene.',
    question: 'هل الجرس علامة لنهاية المشهد؟',
    evidence,
  }
  const result = await invoke(client, key, 'finish_discovery', { run, offer })
  expect(result.status).toBe('closed')
  const { items }: { items: Discovery[] } = await ownerPost(owner, { action: 'list' })
  const item = items.find((item) => item.title === offer.title)
  if (!item) throw Error('No synthetic discovery')
  return { item, entryIds, agentId: agent.id }
}
