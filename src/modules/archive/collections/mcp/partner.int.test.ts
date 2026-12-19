import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { expect, it } from 'vitest'
import { invitationFixture } from '../../../../../test/invitation.test-utils'

const { archive, invitation, prepare, begin, post } = invitationFixture()
const scope = (run?: string) => archive.callTool('invited_scope', { run })
const close = (run: string) => archive.callTool('close_invitation', { run })
const tools = async () =>
  (
    await archive.post({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })
  ).result.tools.map((tool: { name: string }) => tool.name)
it('reconciles a lost begin response only for its trusted binding and never resets or replaces the grant', async () => {
  expect((await scope()).data.error).toBe('no_invitation')
  const { id } = await archive.entry('قال «استنى». I decided early. التنفيذ اتأخر.')
  const entryIds = [id]
  const first = await prepare(entryIds)
  const other = { ...first, binding: randomUUID() }
  const status = async () => (await invitation({ ...first, action: 'status' })).json()
  expect(await status()).toEqual({ status: 'pending' })
  expect((await scope()).isError).toBe(true)
  expect((await invitation({ ...first, action: 'begin' })).status).toBe(200)
  const receipt = await status()
  const { run } = receipt
  expect(receipt).toMatchObject({ status: 'active', remaining: 200 })
  expect((await scope()).data).toEqual({ error: 'unavailable' })
  expect((await scope(randomUUID())).isError).toBe(true)
  for (const action of ['begin', 'status', 'cancel'])
    expect((await invitation({ action, ...other })).status).toBe(409)
  expect(
    (await invitation({ action: 'prepare', binding: other.binding, mode: 'read', entryIds }))
      .status,
  ).toBe(409)
  expect((await invitation({ ...first, action: 'begin', mode: 'discover' })).status).toBe(400)
  expect((await scope(run)).data).toMatchObject({ entryIds, remaining: 199, mode: 'read' })
  const repeated = await invitation({ ...first, action: 'begin' })
  expect(await repeated.json()).toEqual({ ...receipt, remaining: 199 })
  expect(await tools()).toEqual([
    'getConfigInfo',
    'invited_scope',
    'search_originals',
    'reread_original',
    'close_invitation',
  ])
  for (const name of ['finish_discovery', 'invited_knowledge']) {
    const denied = await archive.post({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: { run } },
    })
    expect(denied.error.message).toBe('Tool ' + name + ' not found')
  }
  const search = async (term: string) =>
    (await archive.callTool('search_originals', { run, term })).data.matches
  expect(await search('تردد')).toEqual([])
  expect(await search('اتأخر')).toEqual([{ entryId: id, count: 1, offsets: [0] }])
  expect(await search('DECIDED')).toEqual(await search('اتأخر'))
  expect((await close(run)).data.status).toBe('closed')
  expect((await invitation({ ...first, action: 'begin' })).status).toBe(409)
  const next = await begin(entryIds, [], 'discover')
  expect(await tools()).toContain('finish_discovery')
  expect((await close(run)).isError).toBe(true)
  expect((await invitation({ ...first, action: 'cancel' })).status).toBe(409)
  expect((await scope(next)).data.remaining).toBe(199)
  expect((await archive.callTool('finish_discovery', { run: next })).data.status).toBe('closed')
})

it('keeps approval off the reader, validates the frozen selection and refuses changed pending evidence', async () => {
  const { id } = await archive.entry('A choice.')
  const request = {
    action: 'prepare',
    mode: 'read',
    binding: randomUUID(),
    agentId: archive.agentId,
    entryIds: [id],
  }
  const denied = await post(request, '/archive/invitation', 'agents API-Key ' + archive.agentKey)
  expect(denied.status).toBe(403)
  expect((await invitation({ ...request, entryIds: [id, id] })).status).toBe(409)
  expect((await invitation({ ...request, entryIds: 'all' })).status).toBe(400)
  const ticket = await prepare([id])
  await archive.trash(id)
  for (const action of ['begin', 'status']) {
    expect(await (await invitation({ ...ticket, action })).json()).toEqual({ status: 'stale' })
  }
  expect((await scope()).isError).toBe(true)
  expect(await (await invitation({ ...ticket, action: 'cancel' })).json()).toEqual({
    status: 'closed',
  })
  expect((await invitation({ ...ticket, action: 'begin' })).status).toBe(409)
})

it('rejects a changed unread dependency, closes stale runs and enforces expiry, exhaustion and owner revoke', async () => {
  const { id } = await archive.entry('first')
  const second = await archive.entry('second')
  const stale = await begin([id, second.id])
  await archive.trash(second.id)
  expect((await archive.callTool('reread_original', { run: stale, entryId: id })).data.error).toBe(
    'stale',
  )
  expect((await close(stale)).data.status).toBe('closed')
  const expired = await begin([id])
  const db = archive.payload.db.drizzle
  await db.execute(
    sql`UPDATE agents SET invitation=jsonb_set(invitation,'{expires}','0'::jsonb) WHERE id=${archive.agentId}`,
  )
  expect((await scope(expired)).data.error).toBe('expired')
  const last = await begin([id])
  await db.execute(
    sql`UPDATE agents SET invitation=jsonb_set(invitation,'{remaining}','1'::jsonb) WHERE id=${archive.agentId}`,
  )
  expect((await scope(last)).data.remaining).toBe(0)
  expect((await scope(last)).data.error).toBe('grant_ended')
  const revoked = await begin([id])
  await invitation({ action: 'revoke' })
  expect((await scope(revoked)).data.error).toBe('grant_ended')
})

it('advertises the same guidance and capabilities to modern clients', async () => {
  const { result } = await archive.post(
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'server/discover',
      params: {
        _meta: {
          'io.modelcontextprotocol/protocolVersion': '2026-07-28',
          'io.modelcontextprotocol/clientInfo': { name: 'fixture', version: '1' },
          'io.modelcontextprotocol/clientCapabilities': {},
        },
      },
    },
    { 'MCP-Protocol-Version': '2026-07-28', 'Mcp-Method': 'server/discover' },
  )
  expect(result).toMatchObject({
    supportedVersions: ['2026-07-28'],
    capabilities: { tools: {}, prompts: {} },
  })
  expect(result.instructions).toContain('Independent readings')
})

it('serves six opt-in workflows without requiring a thesis or broad reader', async () => {
  const rpc = (method: string, params = {}) =>
    archive.post({ jsonrpc: '2.0', id: 1, method, params })
  const prompts = (await rpc('prompts/list')).result.prompts
  expect(prompts.map((item: { name: string }) => item.name).sort()).toEqual([
    'archive_blind_auditor',
    'archive_discovery',
    'archive_evaluator',
    'archive_extraction',
    'archive_synthesis',
    'archive_thinking_partner',
  ])
  for (const { name } of prompts) {
    const { result } = await rpc('prompts/get', { name, arguments: {} })
    expect(result.messages).toHaveLength(1)
    const [message] = result.messages
    expect(message.role).toBe('user')
    expect(message.content.text).toContain('no prior account')
    expect(message.content.text).toContain('reread_original')
    expect(message.content.text).not.toContain('read_original_context')
  }
})
