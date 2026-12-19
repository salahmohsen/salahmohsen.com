import { randomUUID } from 'node:crypto'
import { handleEndpoints } from 'payload'
import { beforeAll, beforeEach, afterAll, afterEach, expect } from 'vitest'
import { discoveryPath } from '@/modules/archive/model/discovery'
import { PartnerRelay } from '@/modules/archive/server/partner-relay'
import { archiveMcp } from './archive-mcp.test-utils'

export const invitationFixture = () => {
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

  const prepare = async (entryIds: number[], knowledge: string[] = [], mode = 'read') => {
    const binding = randomUUID()
    const response = await invitation({ action: 'prepare', entryIds, mode, binding, knowledge })
    expect(response.status).toBe(200)
    const { operation } = await response.json()
    return { binding, operation }
  }
  const begin = async (entryIds: number[], knowledge: string[] = [], mode = 'read') => {
    const ticket = await prepare(entryIds, knowledge, mode)
    const result = await invitation({ action: 'begin', ...ticket })
    expect(result.status).toBe(200)
    return (await result.json()).run as string
  }

  beforeEach(async () => {
    const connection = await archive.payload.db.pool.connect()
    try {
      await connection.query(
        "SELECT pg_advisory_lock(hashtext('test.discovery-deletion-revokes-all-invitations'))",
      )
    } catch (error) {
      connection.release(true)
      throw error
    }
    return () => connection.release(true)
  })
  afterEach(async () => {
    expect((await invitation({ action: 'revoke' })).status).toBe(200)
  })
  afterAll(async () => {
    await archive.payload.delete({ collection: 'users', id: userId, overrideAccess: true })
  })
  const host = () => {
    const chat = Symbol()
    return {
      verifiedChat: () => chat,
      owner: invitation,
      reader: archive.reader,
      agentId: archive.agentId,
    }
  }
  return {
    archive,
    host,
    async connect(approval: ConstructorParameters<typeof PartnerRelay>[1]) {
      const relay = new PartnerRelay(host(), approval)
      await relay.prepare()
      await relay.start()
      return relay.reader
    },
    prepare,
    begin,
    post,
    invitation,
    get owner() {
      return owner
    },
    get userId() {
      return userId
    },
  }
}
