import { randomUUID } from 'node:crypto'
import { payloadApiHandlers } from '@payloadcms/tanstack-start/routes'
import {
  getPayload,
  handleEndpoints,
  type Payload,
  type SanitizedConfig,
  type Where,
} from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import config from '@/payload.config'
import { plainTextToLexical } from '@/modules/archive/model/entry-text'

const missingId = 2_147_483_647
const ownerArchive = ['encounters', 'inquiries', 'projects', 'discoveries'] as const
const readable = [
  'users',
  'agents',
  'private-media',
  'payload-query-presets',
  ...ownerArchive,
] as const
const writable = [
  ...ownerArchive,
  'users',
  'agents',
  'private-media',
  'media',
  'folders',
  'tags',
  'payload-query-presets',
] as const
const mcpTools = ['findDocuments', 'countDocuments'] as const
const archiveMcp = [
  'entries',
  'sources',
  'people',
  'life-events',
  'claims',
  'mentions',
  'connections',
  'creative-seeds',
] as const
const archiveCreates = {
  sources: { title: 'Agent source', type: 'book' },
  people: { name: 'Agent person' },
  'life-events': { title: 'Agent event' },
} as const
const synthesisTools = [
  'read_original_context',
  'explore_evidence',
  'retrieve_claim_candidates',
  'commit_entry_extraction',
  'score_creative_seeds',
  'propose_seed_questions',
] as const
const unexposed = [
  'users',
  'agents',
  'private-media',
  'media',
  'folders',
  'tags',
  ...ownerArchive,
] as const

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

  const apiHandlers = payloadApiHandlers({ getConfig: async () => sanitized })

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

      expect(login.status).toBe(403)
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

    it.each([
      ...synthesisTools,
      'invited_scope',
      'search_originals',
      'reread_original',
      'finish_discovery',
      'close_invitation',
      'invited_knowledge',
    ])('refuses %s to anonymous callers and signed-in users', async (name) => {
      const params = { name, arguments: {} }

      expect((await mcp('tools/call', undefined, params)).status).toBe(403)
      expect((await mcp('tools/call', `JWT ${userToken}`, params)).status).toBe(403)
    })

    it('sends boundaries at initialization and denies the invitation path to broad agents', async () => {
      const init = await mcp('initialize', asAgent(), {
        protocolVersion: '2025-11-25',
        capabilities: {},
        clientInfo: { name: 'fixture', version: '1' },
      })
      expect((await init.json()).result.instructions).toContain('Independent readings')
      const denied = await mcp('tools/call', asAgent(), { name: 'invited_scope', arguments: {} })
      expect((await denied.json()).error.message).toBe('Tool invited_scope not found')
    })

    it('rejects the plugin development bypass before authentication', async () => {
      const denied = await request('/api/mcp?overrideAccess=true', { method: 'POST' })
      expect(denied.status).toBe(403)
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

    it('lists only generic reads and dedicated tools and exposes only the archive collections', async () => {
      const list = await mcp('tools/list', asAgent())
      const call = await mcp('tools/call', asAgent(), { name: 'getConfigInfo', arguments: {} })

      expect(list.status).toBe(200)
      expect((await list.json()).result.tools.map((tool: { name: string }) => tool.name)).toEqual([
        'countDocuments',
        'findDocuments',
        'getConfigInfo',
        ...synthesisTools,
      ])
      expect((await call.json()).result.content[0].text).toBe(
        'Collections: entries, sources, people, life-events, claims, mentions, connections, creative-seeds\nGlobals: none',
      )
    })

    it.each([
      'updateDocument',
      'deleteDocuments',
      'duplicateDocument',
      'restoreVersion',
      'findVersions',
      'getCollectionSchema',
      'findGlobal',
      'updateGlobal',
    ])('has no %s tool', async (name) => {
      const response = await mcp('tools/call', asAgent(), { name, arguments: { slug: 'sources' } })

      expect((await response.json()).error.message).toBe(`Tool ${name} not found`)
    })

    it.each([...archiveMcp, ...unexposed])('exposes no generic create for %s', async (slug) => {
      const documents = [{ data: archiveCreates[slug as keyof typeof archiveCreates] ?? {} }]
      const response = await mcp('tools/call', asAgent(), {
        name: 'createDocuments',
        arguments: { slug, documents },
      })
      expect((await response.json()).error.message).toBe('Tool createDocuments not found')
    })

    describe.each(archiveMcp)('%s tools', (slug) => {
      it.each(mcpTools)('%s', async (name) => {
        const response = await mcp('tools/call', asAgent(), { name, arguments: { slug } })
        expect((await response.json()).result.isError).not.toBe(true)
      })
    })

    it('serves versioned workflows only to authenticated agents', async () => {
      const names = ['archive_extraction', 'archive_evaluator']
      const list = await mcp('prompts/list', asAgent())
      expect(
        (await list.json()).result.prompts.map((item: { name: string }) => item.name).sort(),
      ).toEqual(names.toSorted())
      for (const name of names) {
        const params = { name, arguments: {} }
        expect((await mcp('prompts/get', undefined, params)).status).toBe(403)
        const response = await mcp('prompts/get', asAgent(), params)
        const text = (await response.json()).result.messages[0].content.text
        expect(text).toContain('archive-v2')
        expect(text).toContain('Never write or edit an Entry')
        expect(text).toContain('no prior account')
      }
    })

    describe.each(unexposed)('%s tools', (slug) => {
      it.each(mcpTools)('refuses %s', async (name) => {
        const response = await mcp('tools/call', asAgent(), {
          name,
          arguments: { slug },
        })
        const result = (await response.json()).result

        expect(result.isError).toBe(true)
        expect(result.content[0].text).toBe(
          `Error: MCP access to "${name}" is not enabled for collection "${slug}"`,
        )
      })
    })
  })

  describe('archive REST access for agents', () => {
    it.each(archiveMcp)('reads %s', async (slug) => {
      expect((await json('GET', `/api/${slug}`, asAgent())).status).toBe(200)
    })

    it('denies every generic archive create', async () => {
      for (const [slug, data] of Object.entries(archiveCreates)) {
        const response = await json('POST', `/api/${slug}`, asAgent(), data)
        expect(response.status).toBe(403)
      }
      for (const slug of ['entries', 'claims', 'mentions', 'connections', 'creative-seeds']) {
        expect((await json('POST', `/api/${slug}`, asAgent(), {})).status).toBe(403)
      }
    })

    it.each(archiveMcp)('never updates or deletes %s', async (slug) => {
      expect((await json('PATCH', `/api/${slug}/${missingId}`, asAgent())).status).toBe(403)
      expect((await json('DELETE', `/api/${slug}/${missingId}`, asAgent())).status).toBe(403)
    })

    it('refuses the archive-profile global', async () => {
      expect((await json('GET', '/api/globals/archive-profile', asAgent())).status).toBe(403)
      expect((await json('POST', '/api/globals/archive-profile', asAgent())).status).toBe(403)
    })

    it.each([
      ['entries', { title: 'Trashed entry', kind: 'diary', body: plainTextToLexical('body') }],
      ['creative-seeds', { workingQuestion: 'Trashed seed', seedType: 'arc' }],
    ] as const)('hides a trashed %s from agent reads and counts', async (slug, data) => {
      const doc = await payload.create({
        collection: slug,
        data: data as never,
        overrideAccess: true,
      })
      const where = { id: { equals: doc.id } }
      const tool = async (name: string) =>
        (
          await (
            await mcp('tools/call', asAgent(), {
              name,
              arguments: { slug, trash: true, where },
            })
          ).json()
        ).result.content[0].text as string

      expect(await tool('findDocuments')).toContain('Total: 1 documents')
      expect(await tool('countDocuments')).toContain('contains 1 matching documents')

      await payload.update({
        collection: slug,
        id: doc.id,
        data: { deletedAt: new Date().toISOString() },
        overrideAccess: true,
      })
      const rest = await json(
        'GET',
        `/api/${slug}?trash=true&where[id][equals]=${doc.id}`,
        asAgent(),
      )

      expect(await tool('findDocuments')).toContain('Total: 0 documents')
      expect(await tool('countDocuments')).toContain('contains 0 matching documents')
      expect((await rest.json()).docs).toEqual([])
      await payload.delete({ collection: slug, id: doc.id, trash: true, overrideAccess: true })
    })

    describe('entry bodies', () => {
      const phrase = `نص سري ${randomUUID()}`
      const bodyText = `## عنوان\n> ${phrase}\n- English bullet`
      const lexical = (children: unknown[]) =>
        ({
          root: { type: 'root', version: 1, direction: null, format: '', indent: 0, children },
        }) as never
      const textNode = (value: string) => ({
        type: 'text',
        version: 1,
        text: value,
        format: 0,
        style: '',
        mode: 'normal',
        detail: 0,
      })
      const blockNode = (
        type: string,
        children: unknown[],
        extra: Record<string, unknown> = {},
      ) => ({
        type,
        version: 1,
        direction: null,
        format: '',
        indent: 0,
        children,
        ...extra,
      })
      let entryId: number
      let claimId: number
      let mentionId: number
      let sourceId: number
      let seedId: number

      beforeAll(async () => {
        const entry = await payload.create({
          collection: 'entries',
          data: {
            title: `bodies ${phrase}`,
            kind: 'diary',
            body: lexical([
              blockNode('heading', [textNode('عنوان')], { tag: 'h2' }),
              blockNode('quote', [textNode(phrase)]),
              blockNode(
                'list',
                [blockNode('listitem', [textNode('English bullet')], { value: 1 })],
                {
                  listType: 'bullet',
                  start: 1,
                  tag: 'ul',
                },
              ),
            ]),
          },
          overrideAccess: true,
        })
        const source = await payload.create({
          collection: 'sources',
          data: { title: `source ${phrase}`, type: 'book' },
          overrideAccess: true,
        })
        await payload.update({
          collection: 'entries',
          id: entry.id,
          data: { subjects: [{ relationTo: 'sources', value: source.id }] },
          overrideAccess: true,
        })
        const seed = await payload.create({
          collection: 'creative-seeds',
          data: { workingQuestion: `seed ${phrase}`, seedType: 'arc', riffs: [entry.id] },
          overrideAccess: true,
        })
        const claim = await payload.create({
          collection: 'claims',
          data: { kind: 'claim', language: 'en', statement: `claim ${phrase}` },
          overrideAccess: true,
        })
        const mention = await payload.create({
          collection: 'mentions',
          data: { verbatimExcerpt: phrase, entry: entry.id, claim: claim.id, voiceType: 'self' },
          overrideAccess: true,
        })
        entryId = entry.id
        claimId = claim.id
        mentionId = mention.id
        sourceId = source.id
        seedId = seed.id
      })

      afterAll(async () => {
        await payload.delete({ collection: 'mentions', id: mentionId, overrideAccess: true })
        await payload.delete({ collection: 'claims', id: claimId, overrideAccess: true })
        await payload.delete({ collection: 'creative-seeds', id: seedId, overrideAccess: true })
        await payload.delete({ collection: 'sources', id: sourceId, overrideAccess: true })
        await payload.delete({
          collection: 'entries',
          id: entryId,
          trash: true,
          overrideAccess: true,
        })
      })

      it('gives agents bodyText and never the rich body over MCP', async () => {
        const response = await mcp('tools/call', asAgent(), {
          name: 'findDocuments',
          arguments: { slug: 'entries', where: { id: { equals: entryId } } },
        })
        const text: string = (await response.json()).result.content[0].text
        const doc = JSON.parse(/```json\n([\s\S]*?)\n```/.exec(text)?.[1] ?? 'null')

        expect(doc.bodyText).toBe(bodyText)
        expect(doc).not.toHaveProperty('body')
      })

      it('gives agents bodyText and never the rich body over REST', async () => {
        const response = await json('GET', `/api/entries?where[id][equals]=${entryId}`, asAgent())
        const [doc] = (await response.json()).docs

        expect(doc.bodyText).toBe(bodyText)
        expect(doc).not.toHaveProperty('body')
      })

      it('gives agents bodyText and a null body over GraphQL', async () => {
        const response = await apiHandlers.POST({
          request: new Request('http://localhost/api/graphql', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: asAgent() },
            body: JSON.stringify({
              query: `{ Entries(where: { id: { equals: ${entryId} } }) { docs { body bodyText } } }`,
            }),
          }),
        })
        const result = await response.json()
        const [doc] = result.data.Entries.docs

        expect(doc).toEqual({ body: null, bodyText })
      })

      it('gives agents bodyText and never the rich body on a populated mention entry', async () => {
        const response = await json(
          'GET',
          `/api/mentions?depth=1&where[id][equals]=${mentionId}`,
          asAgent(),
        )
        const [mention] = (await response.json()).docs

        expect(mention.entry.bodyText).toBe(bodyText)
        expect(mention.entry).not.toHaveProperty('body')
      })

      it('gives agents bodyText and never the rich body on a source entries join', async () => {
        const response = await json(
          'GET',
          `/api/sources?depth=1&where[id][equals]=${sourceId}`,
          asAgent(),
        )
        const [source] = (await response.json()).docs
        const [entry] = source.entries.docs

        expect(entry.bodyText).toBe(bodyText)
        expect(entry).not.toHaveProperty('body')
      })

      it('gives agents bodyText and never the rich body on populated seed riffs', async () => {
        const response = await json(
          'GET',
          `/api/creative-seeds?depth=1&where[id][equals]=${seedId}`,
          asAgent(),
        )
        const [seed] = (await response.json()).docs
        const [riff] = seed.riffs

        expect(riff.bodyText).toBe(bodyText)
        expect(riff).not.toHaveProperty('body')
      })

      it('lets users read the rich body', async () => {
        const response = await json('GET', `/api/entries/${entryId}`, `JWT ${userToken}`)
        const doc = await response.json()

        expect(doc.body.root.type).toBe('root')
        expect(doc.bodyText).toBe(bodyText)
      })

      it('refuses agent filters and sorts on body but allows bodyText', async () => {
        const byBody = await json('GET', '/api/entries?where[body][exists]=true', asAgent())
        const sortBody = await json('GET', '/api/entries?sort=body', asAgent())
        const byText = await json(
          'GET',
          `/api/entries?where[bodyText][like]=${encodeURIComponent(phrase)}`,
          asAgent(),
        )

        expect(byBody.status).toBe(400)
        expect(sortBody.status).toBe(400)
        expect(byText.status).toBe(200)
        expect((await byText.json()).docs.map((doc: { id: number }) => doc.id)).toEqual([entryId])
      })
    })

    describe('correspondence threads', () => {
      const phrase = `رسالة سرية ${randomUUID()}`
      const outbound = `question ${randomUUID()}`
      const inbound = `reply ${randomUUID()}`
      let personId: number
      let threadId: number

      beforeAll(async () => {
        const person = await payload.create({
          collection: 'people',
          data: { name: `sender ${phrase}` },
          overrideAccess: true,
        })
        const thread = await payload.create({
          collection: 'entries',
          data: {
            title: `thread ${phrase}`,
            kind: 'correspondence',
            correspondence: {
              channel: 'email',
              threadRef: `gmail:thread:${phrase}`,
              messages: [
                { direction: 'outbound', sentAt: '2026-01-01T10:00:00.000Z', body: outbound },
                {
                  direction: 'inbound',
                  sentAt: '2026-01-02T10:00:00.000Z',
                  from: person.id,
                  body: inbound,
                },
              ],
            },
          },
          overrideAccess: true,
        })
        personId = person.id
        threadId = thread.id
      })

      afterAll(async () => {
        await payload.delete({
          collection: 'entries',
          id: threadId,
          trash: true,
          overrideAccess: true,
        })
        await payload.delete({ collection: 'people', id: personId, overrideAccess: true })
      })

      const queryEntries = async (where: object, name: 'findDocuments' | 'countDocuments') => {
        const response = await mcp('tools/call', asAgent(), {
          name,
          arguments: { slug: 'entries', where },
        })
        return (await response.json()).result as {
          content: Array<{ text: string }>
        }
      }

      it('gives agents the compiled text, channel, thread reference and senders but no messages', async () => {
        const result = await queryEntries({ id: { equals: threadId } }, 'findDocuments')
        const doc = JSON.parse(
          /```json\n([\s\S]*?)\n```/.exec(result.content[0]?.text ?? '')?.[1] ?? 'null',
        )
        const rest = (
          await (await json('GET', `/api/entries?where[id][equals]=${threadId}`, asAgent())).json()
        ).docs[0]

        for (const seen of [doc, rest]) {
          expect(seen.bodyText).toContain(phrase)
          expect(seen.bodyText.split('\n')).toEqual([
            '[2026-01-01 | outbound | Owner]',
            outbound,
            '',
            `[2026-01-02 | inbound | sender ${phrase}]`,
            inbound,
          ])
          expect(seen).not.toHaveProperty('body')
          expect(seen.correspondence).toMatchObject({
            channel: 'email',
            threadRef: `gmail:thread:${phrase}`,
          })
          expect(seen.correspondence).not.toHaveProperty('messages')
          expect(
            seen.subjects.map((subject: { value: number | { id: number } }) =>
              typeof subject.value === 'object' ? subject.value.id : subject.value,
            ),
          ).toEqual([personId])
        }
      })

      it('refuses agent filters on the message text and the message sender', async () => {
        const byBody = await json(
          'GET',
          '/api/entries?where[correspondence.messages.body][like]=x',
          asAgent(),
        )
        const bySender = await json(
          'GET',
          `/api/entries?where[correspondence.messages.from][equals]=${personId}`,
          asAgent(),
        )

        expect(byBody.status).toBe(400)
        expect(bySender.status).toBe(400)
        const byChannel = await json(
          'GET',
          `/api/entries?where[correspondence.channel][equals]=email&where[id][equals]=${threadId}`,
          asAgent(),
        )
        expect(byChannel.status).toBe(200)
        expect((await byChannel.json()).docs).toMatchObject([{ id: threadId }])
        const { user } = await payload.auth({ headers: new Headers({ Authorization: asAgent() }) })
        const selected = await payload.findByID({
          collection: 'entries',
          id: threadId,
          user,
          overrideAccess: false,
          select: { correspondence: { channel: true, messages: { from: true, body: true } } },
        })
        expect(selected.correspondence).toEqual({ channel: 'email' })
        const filters: Where[] = [
          { 'correspondence.messages.body': { like: 'x' } },
          { 'correspondence.messages.from': { equals: personId } },
          { 'correspondence.messages.externalId': { equals: 'test' } },
        ]
        for (const where of filters) {
          for (const name of ['findDocuments', 'countDocuments'] as const) {
            expect((await queryEntries(where, name)).content[0]?.text).toContain(
              'cannot be queried',
            )
          }
          await expect(
            payload.count({ collection: 'entries', user, overrideAccess: false, where }),
          ).rejects.toMatchObject({ status: 400 })
        }
      })

      it('lets users read the messages', async () => {
        const doc = await (
          await json('GET', `/api/entries/${threadId}?depth=0`, `JWT ${userToken}`)
        ).json()

        expect(doc.correspondence.messages).toMatchObject([
          { direction: 'outbound', body: outbound },
          { direction: 'inbound', body: inbound, from: personId },
        ])
      })
    })

    it('never reads entry versions', async () => {
      expect((await json('GET', '/api/entries/versions', asAgent())).status).toBe(403)
    })
  })
})
