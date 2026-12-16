import { randomUUID } from 'node:crypto'
import { asc, cosineDistance, inArray } from '@payloadcms/db-postgres/drizzle'
import { getPayload, handleEndpoints, type Payload, type SanitizedConfig } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import config from '@/payload.config'

const missingId = 2_147_483_647
const archiveCollections = [
  'entries',
  'works',
  'people',
  'life-events',
  'claims',
  'mentions',
  'connections',
  'creative-seeds',
] as const

const basis = (...weights: number[]) =>
  Array.from({ length: 1024 }, (_, index) => weights[index] ?? 0)

const vectorLiteral = (values: number[]) => `[${values.join(',')}]`

describe('archive', () => {
  let payload: Payload
  let sanitized: SanitizedConfig
  let userId: number
  let userToken: string
  const tag = randomUUID()
  const created: Array<[Parameters<Payload['delete']>[0]['collection'], number]> = []

  const request = (path: string, init: RequestInit = {}) =>
    handleEndpoints({ config: sanitized, request: new Request(`http://localhost${path}`, init) })

  const send = (method: string, path: string, authorization?: string) =>
    request(path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(authorization ? { Authorization: authorization } : {}),
      },
      body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify({}),
    })

  const make = async <Slug extends (typeof archiveCollections)[number]>(
    collection: Slug,
    data: Record<string, unknown>,
  ) => {
    const doc = await payload.create({
      collection,
      data: data as never,
      overrideAccess: true,
    })
    created.push([collection, doc.id])
    return doc
  }

  const joinIds = (join: { docs?: Array<number | { id: number }> } | null | undefined) =>
    (join?.docs ?? []).map((doc) => (typeof doc === 'object' ? doc.id : doc)).sort()

  beforeAll(async () => {
    sanitized = await config
    payload = await getPayload({ config })
    const password = randomUUID()
    const email = `archive-${randomUUID()}@example.com`
    const user = await payload.create({
      collection: 'users',
      data: { email, password },
      overrideAccess: true,
    })
    userId = user.id
    userToken =
      (await payload.login({ collection: 'users', data: { email, password } })).token ?? ''
  })

  afterAll(async () => {
    for (const [collection, id] of created.reverse()) {
      await payload.delete({ collection, id, overrideAccess: true, trash: true })
    }
    await payload.delete({ collection: 'users', id: userId, overrideAccess: true })
  })

  describe.each(archiveCollections)('%s access', (slug) => {
    it.each([
      ['GET', `/api/${slug}`],
      ['POST', `/api/${slug}`],
      ['PATCH', `/api/${slug}/${missingId}`],
      ['DELETE', `/api/${slug}/${missingId}`],
    ])('refuses an anonymous %s %s', async (method, path) => {
      expect((await send(method, path)).status).toBe(403)
    })

    it('lets a signed-in user read', async () => {
      expect((await send('GET', `/api/${slug}`, `JWT ${userToken}`)).status).toBe(200)
    })
  })

  describe('archive-profile global', () => {
    it.each([['GET'], ['POST']])('refuses an anonymous %s', async (method) => {
      expect((await send(method, '/api/globals/archive-profile')).status).toBe(403)
    })

    it('lets a signed-in user read it', async () => {
      expect((await send('GET', '/api/globals/archive-profile', `JWT ${userToken}`)).status).toBe(
        200,
      )
    })
  })

  describe('entry content fingerprint', () => {
    const base = { title: `عنوان ${tag}`, kind: 'diary', body: 'سطر أول\nline two' }
    const read = (id: number) =>
      payload.findByID({ collection: 'entries', id, overrideAccess: true })

    it('is a SHA-256 hex digest that equal content shares', async () => {
      const first = await make('entries', base)
      const second = await make('entries', base)
      const crlf = await make('entries', { ...base, body: 'سطر أول\r\nline two  ' })

      const fingerprint = (await read(first.id)).processing?.contentFingerprint
      expect(fingerprint).toMatch(/^[0-9a-f]{64}$/)
      expect((await read(second.id)).processing?.contentFingerprint).toBe(fingerprint)
      expect((await read(crlf.id)).processing?.contentFingerprint).toBe(fingerprint)
    })

    it('changes with the body, keeps the other processing fields and ignores unrelated edits', async () => {
      const entry = await make('entries', {
        ...base,
        processing: { lastExtractedFingerprint: 'previous', importRef: 'import-1' },
      })
      const before = (await read(entry.id)).processing?.contentFingerprint

      await payload.update({
        collection: 'entries',
        id: entry.id,
        data: { needsReview: true },
        overrideAccess: true,
      })
      expect((await read(entry.id)).processing?.contentFingerprint).toBe(before)

      await payload.update({
        collection: 'entries',
        id: entry.id,
        data: { body: 'new body' },
        overrideAccess: true,
      })
      const after = await read(entry.id)
      expect(after.processing?.contentFingerprint).toMatch(/^[0-9a-f]{64}$/)
      expect(after.processing?.contentFingerprint).not.toBe(before)
      expect(after.processing).toMatchObject({
        lastExtractedFingerprint: 'previous',
        importRef: 'import-1',
      })
    })
  })

  describe('connection rules', () => {
    let claimA: number
    let claimB: number
    let claimC: number
    let entry: number

    const connect = (sourceClaim: number, type: string, targetClaim: number) =>
      make('connections', { sourceClaim, type, targetClaim })

    const selfMention = (claim: number) =>
      make('mentions', {
        verbatimExcerpt: `أنا ${tag}`,
        entry,
        claim,
        voiceType: 'self',
      })

    beforeAll(async () => {
      const claim = (statement: string) =>
        make('claims', { kind: 'claim', language: 'en', statement: `${statement} ${tag}` })
      entry = (await make('entries', { title: `entry ${tag}`, kind: 'diary', body: 'body' })).id
      claimA = (await claim('A')).id
      claimB = (await claim('B')).id
      claimC = (await claim('C')).id
      await selfMention(claimA)
      await selfMention(claimB)
    })

    it('rejects a claim connected to itself', async () => {
      await expect(connect(claimA, 'supports', claimA)).rejects.toMatchObject({
        data: { errors: [{ path: 'targetClaim' }] },
      })
    })

    it('rejects editing a connection into a self-loop', async () => {
      const connection = await connect(claimA, 'supports', claimB)

      await expect(
        payload.update({
          collection: 'connections',
          id: connection.id,
          data: { targetClaim: claimA },
          overrideAccess: true,
        }),
      ).rejects.toMatchObject({ data: { errors: [{ path: 'targetClaim' }] } })
    })

    it('rejects evolves-from when a claim has no self-voiced mention', async () => {
      await expect(connect(claimA, 'evolves-from', claimC)).rejects.toMatchObject({
        data: { errors: [{ path: 'type' }] },
      })
      await expect(connect(claimC, 'evolves-from', claimA)).rejects.toMatchObject({
        data: { errors: [{ path: 'type' }] },
      })
    })

    it('accepts evolves-from between two self-voiced claims and other types without mentions', async () => {
      const evolves = await connect(claimA, 'evolves-from', claimB)
      const supports = await connect(claimA, 'supports', claimC)

      expect(evolves.id).toBeTypeOf('number')
      expect(supports.id).toBeTypeOf('number')
    })
  })

  describe('backlinks', () => {
    const ids: Record<string, number> = {}

    beforeAll(async () => {
      const work = await make('works', { title: `work ${tag}`, type: 'book' })
      const person = await make('people', { name: `person ${tag}` })
      const entry = await make('entries', {
        title: `entry ${tag}`,
        kind: 'diary',
        body: 'body',
        subjects: [
          { relationTo: 'works', value: work.id },
          { relationTo: 'people', value: person.id },
        ],
      })
      const source = await make('claims', { kind: 'claim', language: 'en', statement: `s ${tag}` })
      const target = await make('claims', { kind: 'claim', language: 'en', statement: `t ${tag}` })
      const mention = await make('mentions', {
        verbatimExcerpt: `quote ${tag}`,
        entry: entry.id,
        claim: source.id,
        voiceType: 'external-person',
        person: person.id,
        work: work.id,
      })
      const lifeEvent = await make('life-events', {
        title: `event ${tag}`,
        sourceEntries: [entry.id],
        people: [person.id],
      })
      const connection = await make('connections', {
        sourceClaim: source.id,
        type: 'supports',
        targetClaim: target.id,
      })
      Object.assign(ids, {
        work: work.id,
        person: person.id,
        entry: entry.id,
        source: source.id,
        target: target.id,
        mention: mention.id,
        lifeEvent: lifeEvent.id,
        connection: connection.id,
      })
    })

    it('fills the entry backlinks', async () => {
      const entry = await payload.findByID({
        collection: 'entries',
        id: ids.entry ?? 0,
        depth: 0,
        overrideAccess: true,
      })

      expect(joinIds(entry.mentions)).toEqual([ids.mention])
      expect(joinIds(entry.lifeEvents)).toEqual([ids.lifeEvent])
    })

    it('fills the work backlinks', async () => {
      const work = await payload.findByID({
        collection: 'works',
        id: ids.work ?? 0,
        depth: 0,
        overrideAccess: true,
      })

      expect(joinIds(work.mentions)).toEqual([ids.mention])
      expect(joinIds(work.entries)).toEqual([ids.entry])
    })

    it('fills the person backlinks', async () => {
      const person = await payload.findByID({
        collection: 'people',
        id: ids.person ?? 0,
        depth: 0,
        overrideAccess: true,
      })

      expect(joinIds(person.lifeEvents)).toEqual([ids.lifeEvent])
      expect(joinIds(person.mentions)).toEqual([ids.mention])
      expect(joinIds(person.entries)).toEqual([ids.entry])
    })

    it('fills the claim backlinks', async () => {
      const source = await payload.findByID({
        collection: 'claims',
        id: ids.source ?? 0,
        depth: 0,
        overrideAccess: true,
      })
      const target = await payload.findByID({
        collection: 'claims',
        id: ids.target ?? 0,
        depth: 0,
        overrideAccess: true,
      })

      expect(joinIds(source.mentions)).toEqual([ids.mention])
      expect(joinIds(source.outgoingConnections)).toEqual([ids.connection])
      expect(joinIds(source.incomingConnections)).toEqual([])
      expect(joinIds(target.incomingConnections)).toEqual([ids.connection])
    })
  })

  describe('claim embeddings', () => {
    it('has an HNSW cosine index on a vector(1024) column', async () => {
      const column = await payload.db.pool.query<{ type: string }>(
        `SELECT format_type(atttypid, atttypmod) AS type FROM pg_attribute
         WHERE attrelid = 'claims'::regclass AND attname = 'embedding'`,
      )
      const index = await payload.db.pool.query<{ indexdef: string }>(
        `SELECT indexdef FROM pg_indexes WHERE indexname = 'claims_embedding_idx'`,
      )

      expect(column.rows[0]?.type).toBe('vector(1024)')
      expect(index.rows[0]?.indexdef).toMatch(/USING hnsw \(embedding vector_cosine_ops\)/)
    })

    it('orders claims by cosine distance to a query vector', async () => {
      const claim = (label: string) =>
        make('claims', { kind: 'claim', language: 'en', statement: `${label} ${tag}` })
      const near = await claim('near')
      const middle = await claim('middle')
      const far = await claim('far')
      const vectors: Array<[number, number[]]> = [
        [near.id, basis(1)],
        [middle.id, basis(1, 1)],
        [far.id, basis(0, 1)],
      ]
      for (const [id, values] of vectors) {
        await payload.db.pool.query('UPDATE claims SET embedding = $1::vector WHERE id = $2', [
          vectorLiteral(values),
          id,
        ])
      }

      const claims = payload.db.tables.claims
      if (!claims) throw new Error('claims table is missing')
      const rows = await payload.db.drizzle
        .select({ id: claims.id, distance: cosineDistance(claims.embedding, basis(1)) })
        .from(claims)
        .where(
          inArray(
            claims.id,
            vectors.map(([id]) => id),
          ),
        )
        .orderBy(asc(cosineDistance(claims.embedding, basis(1))))

      expect(rows.map((row) => row.id)).toEqual([near.id, middle.id, far.id])
      expect(rows.map((row) => Number(row.distance))).toEqual([
        expect.closeTo(0, 5),
        expect.closeTo(1 - Math.SQRT1_2, 5),
        expect.closeTo(1, 5),
      ])
    })
  })
})
