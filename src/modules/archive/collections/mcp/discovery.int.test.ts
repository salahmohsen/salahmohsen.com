import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { handleEndpoints } from 'payload'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { archiveMcp } from '../../../../../test/archive-mcp.test-utils'
import { discoveryPath, type Discovery } from '../../model/discovery'
import { permitted } from './permits'

const archive = archiveMcp({ scopedReader: true })
const origin = process.env.SERVER_URL ?? 'http://localhost'
const credentials = { email: randomUUID() + '@example.com', password: randomUUID() }
let userId: number
let owner: string

beforeAll(async () => {
  const user = await archive.payload.create({
    collection: 'users',
    data: credentials,
    overrideAccess: true,
  })
  userId = user.id
  const login = await archive.payload.login({ collection: 'users', data: credentials })
  owner = 'JWT ' + login.token
})

const post = (body: object, path = discoveryPath, authorization = owner, source = origin) =>
  handleEndpoints({
    config: archive.sanitized,
    request: new Request(origin + '/api' + path, {
      method: 'POST',
      headers: { origin: source, authorization, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  })

const invitation = (body: object) =>
  post({ agentId: archive.agentId, ...body }, '/archive/invitation')
const invite = async (entryIds: number[], mode = 'discover') => {
  const result = await invitation({ action: 'invite', entryIds, mode })
  expect(result.status).toBe(200)
  const { run } = (await result.json()) as { run: string }
  return run
}
const list = async () => {
  const response = await post({ action: 'list' })
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  const { items } = (await response.json()) as { items: Discovery[] }
  return items
}
const get = async (id: number) => (await list()).find((item) => item.id === id)!
const act = ({ id, revision }: Discovery, action: string, confirmDelete?: boolean) =>
  post({ id, revision, action, confirmDelete })
const read = (run: string, entryId: number, offset = 0) =>
  archive.callTool('reread_original', { run, entryId, offset })
const search = (run: string, term: string) => archive.callTool('search_originals', { run, term })
const finish = (run: string, offer?: object) => archive.callTool('finish_discovery', { run, offer })

const pair = async () => {
  const texts = ['🔔 الباب مقفول.', 'Perhaps the bell ends a scene.']
  const evidence = await Promise.all(
    texts.map(async (excerpt, i) => {
      const { id } = await archive.entry(excerpt, { occurredAt: '2025-02-0' + (i + 1) })
      return {
        entryId: id,
        start: 0,
        end: Array.from(excerpt).length,
        excerpt,
        role: 'support',
        stance: i ? 'hunch' : 'assert',
      }
    }),
  )
  const offer = {
    model: 'synthetic',
    title: archive.tag,
    reading: 'An ending?',
    alternative: 'Rhythm',
    whyNow: 'Two cues',
    objection: 'Different scenes',
    gap: 'No score',
    overturn: 'Same timing',
    question: 'جرس النهاية؟',
    chronology: 'contrast',
    evidence,
  }
  const ids = evidence.map((e) => e.entryId)
  const open = async (mode = 'discover') => {
    const run = await invite(ids, mode)
    for (const id of ids) expect((await read(run, id)).isError).toBe(false)
    return run
  }
  return { offer, ids, open }
}

afterAll(async () => {
  await invitation({ action: 'revoke' })
  for (const item of await list()) if (item.title === archive.tag) await act(item, 'delete', true)
  await archive.payload.delete({ collection: 'users', id: userId, overrideAccess: true })
})

it('denies generic and privileged tools, uninvited originals, invalid origins and forged grants', async () => {
  const agent = 'agents API-Key ' + archive.agentKey
  const outside = await archive.entry('Outside.')
  const forbidden = { action: 'list' }
  for (const auth of ['', agent]) {
    expect((await post(forbidden, discoveryPath, auth)).status).toBe(403)
    expect(
      (await post({ action: 'revoke', agentId: archive.agentId }, '/archive/invitation', auth))
        .status,
    ).toBe(403)
  }
  expect((await post(forbidden, discoveryPath, owner, 'https://example.com')).status).toBe(403)
  expect((await archive.callTool('invited_scope')).isError).toBe(true)
  for (const slug of ['entries', 'mentions', 'claims', 'discoveries']) {
    for (const name of ['findDocuments', 'countDocuments']) {
      const response = await archive.post({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: { name, arguments: { slug } },
      })
      expect(response.error?.message).toBe('Tool ' + name + ' not found')
    }
  }
  for (const name of [
    'read_original_context',
    'score_creative_seeds',
    'explore_evidence',
    'retrieve_claim_candidates',
    'commit_entry_extraction',
    'propose_seed_questions',
  ]) {
    const response = await archive.post({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: { entryId: outside.id } },
    })
    expect(response.error?.message).toBe('Tool ' + name + ' not found')
  }
  const config = await archive.callTool('getConfigInfo')
  expect(config.text).toBe('Collections: none\nGlobals: none')
  const dream = await archive.entry('A dream.', { kind: 'dream' })
  expect((await invitation({ action: 'invite', mode: 'read', entryIds: [dream.id] })).status).toBe(
    409,
  )
})

it('searches literal variants in invitation order and rereads exact Unicode windows', async () => {
  const first = await archive.entry('A+B.')
  const other = await archive.entry('Not invited.')
  const second = await archive.entry('🔔'.repeat(401) + 'a+b '.repeat(23) + 'م'.repeat(4000))
  const entryIds = [second.id, first.id]
  const run = await invite(entryIds, 'read')
  expect((await archive.callTool('invited_scope')).data).toMatchObject({
    entryIds,
    run,
    mode: 'read',
  })
  expect((await search(run, ' A+B ')).data.matches).toEqual([
    { entryId: second.id, count: 23, offsets: Array.from({ length: 20 }, (_, i) => 101 + i * 4) },
    { entryId: first.id, count: 1, offsets: [0] },
  ])
  expect((await search(run, 'invited')).data.matches).toEqual([])
  expect((await search(run, 'م')).data.matches).toMatchObject([{ count: 4000 }])
  expect((await read(run, second.id)).data.nextOffset).toBe(4000)
  expect((await read(run, second.id, 4000)).data.passage).toBe('م'.repeat(493))
  expect((await read(run, other.id)).data).toEqual({ error: 'unavailable' })
  await invitation({ action: 'revoke' })
  expect((await search(run, 'a')).isError).toBe(true)
})

it('expires invitations, prevents credential widening and closes a read without saving', async () => {
  const { ids, open } = await pair()
  const run = await open('read')
  const db = archive.payload.db.drizzle
  await db.execute(
    sql`UPDATE agents SET invitation=jsonb_set(invitation,'{expires}','0'::jsonb) WHERE id=${archive.agentId}`,
  )
  expect((await read(run, ids[0]!)).isError).toBe(true)
  const next = await invite(ids, 'read')
  expect(permitted(run)).toBe(false)
  expect((await read(run, ids[0]!)).isError).toBe(true)
  expect((await finish(next)).data).toEqual({ status: 'closed' })
  expect(permitted(next)).toBe(false)
  expect((await list()).some((item) => item.title === archive.tag)).toBe(false)
  const user = await archive.payload.findByID({
    collection: 'users',
    id: userId,
    overrideAccess: true,
  })
  const key = await archive.payload.update({
    collection: 'agents',
    id: archive.agentId,
    data: { scopedReader: false },
    user: { ...user, collection: 'users' },
    overrideAccess: false,
  })
  expect(key.scopedReader).toBe(true)
})

it('serializes competing offers and decisions and withdraws context on an edit', async () => {
  const { ids, open, offer } = await pair()
  const run = await open()
  const results = await Promise.all([finish(run, offer), finish(run, offer)])
  expect(results.filter((result) => !result.isError)).toHaveLength(1)
  const items = (await list()).filter((row) => row.title === archive.tag)
  expect(items).toHaveLength(1)
  const [item] = items
  const actions = await Promise.all([act(item!, 'keep'), act(item!, 'dismiss')])
  expect(actions.map((response) => response.status).toSorted()).toEqual([200, 409])
  await archive.payload.update({
    collection: 'entries',
    id: ids[0]!,
    data: { writtenAt: '2025-05-01' },
    overrideAccess: true,
  })
  const stale = await get(item!.id)
  expect(stale).toMatchObject({ stale: true, title: '', evidence: [] })
  expect((await act(stale, 'delete', true)).status).toBe(200)
})

it('requires opened complete independent grounds, authorization and reliable chronology', async () => {
  const { offer, ids, open } = await pair()
  expect((await finish(await open('read'), offer)).isError).toBe(true)
  expect((await finish(await invite(ids), offer)).isError).toBe(true)
  const run = await open()
  const both = (stance: string) => offer.evidence.map((g) => ({ ...g, stance }))
  for (const invalid of [
    { ...offer, chronology: 'change' },
    { ...offer, evidence: both('hunch') },
    { ...offer, evidence: [...both('assert')].reverse(), chronology: 'change' },
    { ...offer, evidence: [offer.evidence[0], offer.evidence[0]] },
    { ...offer, evidence: offer.evidence.map((g) => ({ ...g, end: g.end - 1 })) },
  ])
    expect((await finish(run, invalid)).isError).toBe(true)
  await archive.trash(ids[0]!)
  expect((await finish(run, offer)).isError).toBe(true)
  expect((await search(run, 'bell')).isError).toBe(true)
})

it('suppresses repeat offers, checks revisions and quarantines restored rows after purge', async () => {
  const { open, offer, ids } = await pair()
  const run = await open()
  expect((await finish(run, offer)).data).toEqual({ status: 'closed' })
  expect((await finish(run, offer)).isError).toBe(true)
  const item = (await list()).find((row) => row.title === archive.tag)!
  expect(item).toMatchObject({
    tentative: true,
    stale: false,
    status: 'suggested',
    evidence: offer.evidence,
  })
  expect((await act(item, 'keep')).status).toBe(200)
  expect((await act(item, 'delete', true)).status).toBe(409)
  const kept = await get(item.id)
  expect(kept.status).toBe('kept')
  const context = () =>
    post({ action: 'context', entryId: ids[0] }).then((response) => response.json())
  expect(await context()).toEqual({ items: [kept] })
  expect((await act(kept, 'dismiss')).status).toBe(200)
  expect(await context()).toEqual({ items: [] })
  expect((await finish(await open(), { ...offer, title: 'Reworded' })).isError).toBe(false)
  const dismissed = await get(item.id)
  expect(dismissed).toMatchObject({ status: 'dismissed', title: archive.tag })
  expect((await act(dismissed, 'restore')).status).toBe(200)
  const restored = await get(item.id)
  expect(restored.status).toBe('suggested')
  expect((await act(restored, 'delete')).status).toBe(400)
  const db = archive.payload.db.drizzle
  const {
    rows: [backup],
  } = await db.execute(sql`SELECT * FROM discoveries WHERE id=${item.id}`)
  const pending = await open()
  expect((await act(restored, 'delete', true)).status).toBe(200)
  expect((await finish(pending, offer)).isError).toBe(true)
  for (const row of [item, kept, dismissed, restored]) expect(permitted(row.revision)).toBe(false)
  expect(await get(item.id)).toBeUndefined()
  expect(await context()).toEqual({ items: [] })
  expect(await archive.count('entries', { id: { in: ids } })).toBe(2)
  await db.execute(
    sql`INSERT INTO discoveries SELECT * FROM jsonb_populate_record(NULL::discoveries,${JSON.stringify(backup)}::jsonb)`,
  )
  const stale = await get(item.id)
  expect(stale).toMatchObject({ stale: true, title: '', evidence: [], reading: '' })
  expect((await act(stale, 'keep')).status).toBe(409)
  expect((await act(stale, 'delete', true)).status).toBe(200)
  expect((await finish(await open(), offer)).isError).toBe(false)
  const fresh = (await list()).find((row) => row.title === archive.tag)!
  expect(fresh.id).not.toBe(item.id)
  expect((await act(fresh, 'keep')).status).toBe(200)
  await archive.trash(ids[1]!)
  expect(await context()).toEqual({ items: [] })
  expect(await get(fresh.id)).toMatchObject({ stale: true, evidence: [] })
  expect((await act(await get(fresh.id), 'delete', true)).status).toBe(200)
})
