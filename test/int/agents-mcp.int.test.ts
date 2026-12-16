import { randomUUID } from 'node:crypto'
import { getPayload, handleEndpoints, type Payload, type SanitizedConfig } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import config from '@/payload.config'

const missingId = 2_147_483_647
const readable = ['users', 'agents', 'private-media'] as const
const writable = ['users', 'agents', 'private-media', 'media', 'folders', 'tags'] as const

describe('agents and MCP', () => {
  let payload: Payload
  let sanitized: SanitizedConfig
  let agentId: number
  let agentKey: string
  let userId: number
  let userToken: string

  const request = (path: string, init: RequestInit = {}) =>
    handleEndpoints({ config: sanitized, request: new Request(`http://localhost${path}`, init) })

  const json = (method: string, path: string, authorization: string, body: object = {}) =>
    request(path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: authorization },
      body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify(body),
    })

  const mcp = (method: string, authorization?: string, params: object = {}) =>
    request('/api/mcp', {
      method: 'POST',
      headers: {
        Accept: 'application/json, text/event-stream',
        'Content-Type': 'application/json',
        ...(authorization ? { Authorization: authorization } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    })

  const asAgent = () => `agents API-Key ${agentKey}`

  beforeAll(async () => {
    sanitized = await config
    payload = await getPayload({ config })
    const password = randomUUID()
    const email = `agents-${randomUUID()}@example.com`
    agentKey = randomUUID()
    const agentData = { name: `agent-${randomUUID()}`, apiKey: agentKey }
    const agent = await payload.create({
      collection: 'agents',
      data: agentData,
      overrideAccess: true,
    })
    const user = await payload.create({
      collection: 'users',
      data: { email, password },
      overrideAccess: true,
    })
    const login = await payload.login({ collection: 'users', data: { email, password } })
    agentId = agent.id
    userId = user.id
    userToken = login.token ?? ''
  })

  afterAll(async () => {
    await payload.delete({ collection: 'agents', id: agentId, overrideAccess: true })
    await payload.delete({ collection: 'users', id: userId, overrideAccess: true })
  })

  describe('agents collection', () => {
    it('authenticates with its API key as an agent', async () => {
      const { user } = await payload.auth({ headers: new Headers({ Authorization: asAgent() }) })

      expect(user).toMatchObject({ id: agentId, collection: 'agents' })
    })

    it('offers no email and password login and no admin session', async () => {
      const login = await request('/api/agents/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'agent@example.com', password: 'x' }),
      })
      const me = await json('GET', '/api/users/me', asAgent())

      expect(login.status).toBeGreaterThanOrEqual(400)
      expect((await me.json()).user).toBeNull()
    })

    it('is managed by users', async () => {
      const response = await json('GET', '/api/agents', `JWT ${userToken}`)

      expect(response.status).toBe(200)
    })
  })

  describe.each(readable)('%s read access', (slug) => {
    it('refuses an agent', async () => {
      expect((await json('GET', `/api/${slug}`, asAgent())).status).toBe(403)
    })
  })

  describe.each(writable)('%s write access', (slug) => {
    it.each([
      ['POST', `/api/${slug}`],
      ['PATCH', `/api/${slug}/${missingId}`],
      ['DELETE', `/api/${slug}/${missingId}`],
    ])('refuses an agent %s %s', async (method, path) => {
      expect((await json(method, path, asAgent())).status).toBe(403)
    })
  })

  describe('MCP endpoint', () => {
    it('rejects anonymous callers', async () => {
      expect((await mcp('tools/list')).status).toBe(403)
    })

    it('rejects an unknown API key', async () => {
      expect((await mcp('tools/list', `agents API-Key ${randomUUID()}`)).status).toBe(401)
    })

    it('rejects a signed-in user', async () => {
      expect((await mcp('tools/list', `JWT ${userToken}`)).status).toBe(403)
    })

    it('does not serve OAuth', async () => {
      const register = await request('/api/mcp/oauth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ redirect_uris: ['http://localhost/callback'] }),
      })
      const metadata = await request('/api/mcp/oauth-protected-resource')

      expect(register.status).toBe(404)
      expect(metadata.status).toBe(404)
    })

    it('lists only getConfigInfo to an agent and exposes no collection', async () => {
      const list = await mcp('tools/list', asAgent())
      const call = await mcp('tools/call', asAgent(), { name: 'getConfigInfo', arguments: {} })

      expect(list.status).toBe(200)
      expect((await list.json()).result.tools.map((tool: { name: string }) => tool.name)).toEqual([
        'getConfigInfo',
      ])
      expect((await call.json()).result.content[0].text).toBe('Collections: none\nGlobals: none')
    })
  })
})
