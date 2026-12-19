import { randomUUID } from 'node:crypto'
import { handleEndpoints } from 'payload'
import { beforeAll, afterAll } from 'vitest'
import { discoveryPath } from '@/modules/archive/model/discovery'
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

  afterAll(async () => {
    await invitation({ action: 'revoke' })
    await archive.payload.delete({ collection: 'users', id: userId, overrideAccess: true })
  })
  return {
    archive,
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
