import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { asc, cosineDistance, inArray } from '@payloadcms/db-postgres/drizzle'
import { fieldReducer } from '@payloadcms/ui'
import { fieldSchemasToFormState } from '@payloadcms/ui/forms/fieldSchemasToFormState'
import {
  createPayloadRequest,
  getPayload,
  handleEndpoints,
  ValidationError,
  type Payload,
  type PayloadRequest,
  type SanitizedConfig,
} from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import config from '@/payload.config'
import type { Agent, User } from '@/payload-types'
import { correspondenceField } from '@/modules/archive/collections/entry-correspondence'
import { inTransaction, txRows } from '@/modules/archive/collections/mcp/db'
import { normalizeArabicSearch } from '@/modules/archive/model/arabic-search'
import { contentFingerprint } from '@/modules/archive/model/content-fingerprint'
import { plainTextToLexical } from '@/modules/archive/model/entry-text'
import { nameKey } from '@/modules/archive/model/obsidian-links'
import { runImport } from '@/modules/archive/server/archive-import'

const backendPid = async (req: PayloadRequest) => {
  const { rows } = await txRows<{ pid: number }>(req, sql`SELECT pg_backend_pid() AS pid`)
  return rows[0]!.pid
}

const missingId = 2_147_483_647
const archiveCollections = [
  'encounters',
  'inquiries',
  'projects',
  'entries',
  'sources',
  'people',
  'life-events',
  'claims',
  'mentions',
  'connections',
  'creative-seeds',
] as const

const basis = (...weights: number[]) =>
  Array.from({ length: 1024 }, (_, index) => weights[index] ?? 0)

const richBody = (text: string) => plainTextToLexical(text) as never

const vectorLiteral = (values: number[]) => `[${values.join(',')}]`

describe('archive', () => {
  let payload: Payload
  let sanitized: SanitizedConfig
  let userId: number
  let userToken: string
  let agentId: number
  let asAgent: Agent & { collection: 'agents' }
  let asUser: User & { collection: 'users' }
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

  const duringWrite = async (
    write: (req: PayloadRequest) => Promise<unknown>,
    operation: (req: PayloadRequest) => Promise<unknown>,
  ) => {
    const req = await createPayloadRequest({ payload })
    let pending: Promise<PromiseSettledResult<unknown>[]> | undefined
    try {
      await inTransaction(req, async () => {
        await write(req)
        const contender = await createPayloadRequest({ payload })
        let pid: number | undefined
        pending = Promise.allSettled([
          inTransaction(contender, async () => {
            pid = await backendPid(contender)
            return operation(contender)
          }),
        ])
        await expect
          .poll(async () => {
            const { rows } = await txRows(
              req,
              sql`SELECT 1 FROM pg_locks WHERE pid = ${pid ?? null}
                  AND NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`,
            )
            return rows.length
          })
          .toBeGreaterThan(0)
      })
    } finally {
      await pending
    }
    return (await pending)?.[0]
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
    asUser = { ...user, collection: 'users' }
    userToken =
      (await payload.login({ collection: 'users', data: { email, password } })).token ?? ''
    const agent = await payload.create({
      collection: 'agents',
      data: { name: `agent-${tag}`, apiKey: randomUUID() },
      overrideAccess: true,
    })
    agentId = agent.id
    asAgent = { ...agent, collection: 'agents' }
  })

  afterAll(async () => {
    for (const [collection, id] of created.reverse()) {
      await payload.delete({ collection, id, overrideAccess: true, trash: true })
    }
    await payload.delete({ collection: 'agents', id: agentId, overrideAccess: true })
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

  describe('calendar date validation', () => {
    const base = { title: `تاريخ ${tag}`, kind: 'diary', body: richBody('body') } as const

    it('rejects an impossible date with a field validation error', async () => {
      const error = await payload
        .create({
          collection: 'entries',
          data: { ...base, occurredAt: '2025-02-30T00:00:00.000Z' },
          overrideAccess: true,
        })
        .catch((caught: unknown) => caught)

      expect(error).toBeInstanceOf(ValidationError)
      expect((error as ValidationError).data.errors[0]?.path).toBe('occurredAt')
    })

    it('accepts a leap day', async () => {
      const entry = await make('entries', { ...base, occurredAt: '2024-02-29T00:00:00.000Z' })
      expect(entry.occurredAt).toBe('2024-02-29T00:00:00.000Z')
    })
  })

  describe('entry content fingerprint', () => {
    const base = { title: `عنوان ${tag}`, kind: 'diary', body: richBody('سطر أول\nline two') }
    const read = (id: number) =>
      payload.findByID({ collection: 'entries', id, overrideAccess: true })

    it('is a SHA-256 hex digest that equal content shares', async () => {
      const first = await make('entries', base)
      const second = await make('entries', base)
      const crlf = await make('entries', { ...base, body: richBody('سطر أول\r\nline two  ') })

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
        data: { body: richBody('new body') },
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
      entry = (
        await make('entries', { title: `entry ${tag}`, kind: 'diary', body: richBody('body') })
      ).id
      claimA = (await claim('A')).id
      claimB = (await claim('B')).id
      claimC = (await claim('C')).id
      await selfMention(claimA)
      await selfMention(claimB)
    })

    it('keeps graph provenance and distinct evidence through dismissal and reopening', async () => {
      const owner = { user: asUser, overrideAccess: false, depth: 0 } as const
      const engine = { version: '1', inputFingerprint: tag, idempotencyKey: tag, model: 'test' }
      const link = {
        sourceClaim: claimA,
        type: 'tension',
        targetClaim: claimB,
        qualification: 'partial',
        rationale: tag,
        engine,
      }
      const connection = await make('connections', link)
      await expect(make('connections', link)).rejects.toBeInstanceOf(ValidationError)
      const supporting = await selfMention(claimA)
      const counter = await selfMention(claimB)
      const evidence = {
        claims: [claimA, claimB],
        connections: [connection.id],
        supportingMentions: [supporting.id],
        counterevidenceMentions: [counter.id],
        premise: tag,
        engine,
      }
      const seed = await make('creative-seeds', {
        ...evidence,
        workingQuestion: tag,
        seedType: 'tension',
      })
      for (const status of ['dismissed', 'confirmed'] as const) {
        expect(
          await payload.update({
            collection: 'connections',
            id: connection.id,
            data: { status },
            ...owner,
          }),
        ).toMatchObject({ ...link, status })
      }
      for (const status of ['dismissed', 'incubating'] as const) {
        expect(
          await payload.update({
            collection: 'creative-seeds',
            id: seed.id,
            data: { status },
            ...owner,
          }),
        ).toMatchObject({ ...evidence, status })
      }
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

    it('rejects an invalid entry date as a validation error', async () => {
      const entryData = { title: `date ${tag}`, kind: 'diary' as const, body: richBody('body') }
      const dated = await make('entries', { ...entryData, occurredAt: '2020-01-01T00:00:00.000Z' })

      await expect(
        payload.create({
          collection: 'entries',
          data: { ...entryData, occurredAt: 'not-a-date' },
          overrideAccess: true,
        }),
      ).rejects.toBeInstanceOf(ValidationError)
      await expect(
        payload.update({
          collection: 'entries',
          id: dated.id,
          data: { occurredAt: 'not-a-date' },
          overrideAccess: true,
        }),
      ).rejects.toBeInstanceOf(ValidationError)
    })

    it('lets a stale evolves-from be dismissed but not retargeted', async () => {
      const claim = (label: string) =>
        make('claims', { kind: 'claim', language: 'en', statement: `${label} ${tag}` })
      const [from, to, elsewhere] = await Promise.all([claim('X'), claim('Y'), claim('Z')])
      const [fromVoice] = await Promise.all([selfMention(from.id), selfMention(to.id)])
      const evolves = await connect(from.id, 'evolves-from', to.id)
      await payload.update({
        collection: 'mentions',
        id: fromVoice.id,
        data: { voiceType: 'source' },
        overrideAccess: true,
      })

      const dismissed = await payload.update({
        collection: 'connections',
        id: evolves.id,
        data: { status: 'dismissed' },
        overrideAccess: true,
      })

      expect(dismissed.status).toBe('dismissed')
      await expect(
        payload.update({
          collection: 'connections',
          id: evolves.id,
          data: { targetClaim: elsewhere.id },
          overrideAccess: true,
        }),
      ).rejects.toMatchObject({ data: { errors: [{ path: 'type' }] } })
      await expect(connect(from.id, 'evolves-from', to.id)).rejects.toMatchObject({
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

  describe('archive authorship', () => {
    const create = async <Slug extends (typeof archiveCollections)[number]>(
      collection: Slug,
      data: Record<string, unknown>,
      user: typeof asAgent | typeof asUser,
    ) => {
      const doc = await payload.create({
        collection,
        data: data as never,
        user,
        overrideAccess: false,
        depth: 0,
      })
      created.push([collection, doc.id])
      return doc
    }

    it('keeps an agent life event proposed and ignores its duplicate link', async () => {
      const original = await make('life-events', { title: `original ${tag}` })
      const data = { title: `event ${tag}`, status: 'confirmed', possibleDuplicateOf: original.id }

      const byAgent = await create('life-events', data, asAgent)
      const byUser = await create('life-events', data, asUser)

      expect(byAgent.status).toBe('proposed')
      expect(byAgent.possibleDuplicateOf ?? null).toBeNull()
      expect(byUser.status).toBe('confirmed')
      expect(byUser.possibleDuplicateOf).toBe(original.id)
    })

    it('keeps an agent person proposed and ignores its merge target', async () => {
      const target = await make('people', { name: `target ${tag}` })
      const data = { name: `person ${tag}`, reviewStatus: 'verified', mergedInto: target.id }

      const byAgent = await create('people', data, asAgent)
      const byUser = await create('people', data, asUser)

      expect(byAgent.reviewStatus).toBe('proposed')
      expect(byAgent.mergedInto ?? null).toBeNull()
      expect(byUser.reviewStatus).toBe('verified')
      expect(byUser.mergedInto).toBe(target.id)
    })

    it('flags every agent source for review and leaves user sources as written', async () => {
      const data = { title: `source ${tag}`, type: 'book', needsReview: false }

      const byAgent = await create('sources', data, asAgent)
      const byUser = await create('sources', data, asUser)
      const flagged = await create('sources', { ...data, needsReview: true }, asUser)

      expect(byAgent.needsReview).toBe(true)
      expect(byUser.needsReview).toBe(false)
      expect(flagged.needsReview).toBe(true)
    })

    it('prevents agents from reserving provider IDs or supplying edition and provenance data', async () => {
      const data = {
        title: tag,
        type: 'book',
        identifiers: { googleBooksId: tag },
        edition: { publisher: tag },
        originalTitle: tag,
        originalLanguage: 'ar',
        translations: [{ language: 'en', title: tag }],
        provenance: [{ provider: 'manual' }],
      }
      const proposed = await create('sources', data, asAgent)
      const stored = await payload.findByID({
        collection: 'sources',
        id: proposed.id,
        user: asUser,
        overrideAccess: false,
      })
      expect(stored.identifiers?.googleBooksId ?? null).toBeNull()
      expect(stored.edition?.publisher ?? null).toBeNull()
      expect(stored.originalTitle ?? null).toBeNull()
      expect(stored.originalLanguage ?? null).toBeNull()
      expect(stored.translations ?? []).toEqual([])
      expect(stored.provenance ?? []).toEqual([])
      expect(await create('sources', data, asUser)).toMatchObject(data)
    })

    it('scopes canonical IDs by provider and kind, and repeat events by origin', async () => {
      const id = String(Date.now())
      const film = { title: tag, type: 'film', identifiers: { traktMovieId: id, tmdbMovieId: id } }
      await create('sources', film, asUser)
      await expect(
        create('sources', { ...film, identifiers: { traktMovieId: ` ${id} ` } }, asUser),
      ).rejects.toBeInstanceOf(ValidationError)
      const show = await create(
        'sources',
        { title: tag, type: 'series', identifiers: { traktShowId: id, tmdbShowId: id } },
        asUser,
      )
      const activity = { source: show.id, activity: 'watched' }
      const event = { ...activity, origin: 'trakt', externalEventKey: tag }
      expect(await create('encounters', event, asUser)).toMatchObject({
        ...event,
        datePrecision: 'unknown',
      })
      await expect(create('encounters', event, asUser)).rejects.toBeInstanceOf(ValidationError)
      await create('encounters', { ...event, origin: 'manual' }, asUser)
      await create('encounters', activity, asUser)
      await create('encounters', activity, asUser)
      const stored = await payload.findByID({
        collection: 'sources',
        id: show.id,
        user: asUser,
        overrideAccess: false,
        depth: 0,
      })
      expect(stored.encounters?.totalDocs ?? stored.encounters?.docs?.length).toBe(4)
    })

    it('requires a date for known precision and a complete rating target after partial edits', async () => {
      const show = await create('sources', { title: tag, type: 'series' }, asUser)
      const episode = {
        source: show.id,
        activity: 'watched',
        rating: 9,
        ratingScope: 'episode',
        seasonNumber: 0,
        episodeNumber: 2,
        episodeTitle: tag,
      }
      const stored = await create('encounters', episode, asUser)
      expect(stored).toMatchObject(episode)
      const book = await create('sources', { title: tag, type: 'book' }, asUser)
      await expect(
        payload.update({
          collection: 'sources',
          id: show.id,
          user: asUser,
          overrideAccess: false,
          data: { type: 'book' },
        }),
      ).rejects.toBeInstanceOf(ValidationError)
      const edit = (data: Record<string, unknown>) =>
        payload.update({
          collection: 'encounters',
          id: stored.id,
          data,
          user: asUser,
          overrideAccess: false,
        })
      for (const data of [
        { source: book.id },
        { seasonNumber: null },
        { episodeNumber: null },
        { episodeNumber: 1.5 },
        { rating: null },
        { ratingScope: null },
        { datePrecision: 'year' },
        { occurredAt: '2024-01-01' },
      ]) {
        await expect(edit(data)).rejects.toBeInstanceOf(ValidationError)
      }
      const season = {
        ratingScope: 'season',
        episodeNumber: null,
        episodeTitle: null,
        occurredAt: '2024-01-01T00:00:00.000Z',
        datePrecision: 'year',
      }
      expect(await edit(season)).toMatchObject(season)
      await expect(edit({ seasonNumber: null })).rejects.toBeInstanceOf(ValidationError)
    })

    it('links writing to a work and one encounter without exposing private selections or changing its fingerprint', async () => {
      const owner = { user: asUser, overrideAccess: false, depth: 0 } as const
      const source = await create('sources', { title: tag, type: 'book' }, asUser)
      const encounter = await create('encounters', { source: source.id, activity: 'read' }, asUser)
      const subjects = [{ relationTo: 'sources', value: source.id }]
      const entry = await create(
        'entries',
        { title: tag, kind: 'note', body: richBody(tag), subjects },
        asUser,
      )
      const processing = { extractionVersion: '1', lastExtractedAt: '2026-01-01T00:00:00.000Z' }
      const encounters = [encounter.id]
      await payload.update({
        collection: 'entries',
        id: entry.id,
        data: { encounters, processing },
        ...owner,
      })
      const material = { entries: [entry.id], sources: [source.id] }
      const inquiry = await create('inquiries', { question: tag, ...material, encounters }, asUser)
      const project = await create(
        'projects',
        { title: tag, ...material, inquiries: [inquiry.id] },
        asUser,
      )
      const get = { collection: 'entries', id: entry.id, ...owner } as const
      const saved = await payload.findByID(get)
      expect(saved).toMatchObject({
        subjects,
        encounters,
        bodyText: tag,
        processing: { ...processing, contentFingerprint: entry.processing?.contentFingerprint },
      })
      expect(joinIds(saved.inquiries)).toEqual([inquiry.id])
      expect(joinIds(saved.projects)).toEqual([project.id])
      const agentRead = await payload.findByID({ ...get, user: asAgent, depth: 2 })
      for (const name of ['encounters', 'inquiries', 'projects', 'body'])
        expect(agentRead).not.toHaveProperty(name)
    })
  })

  const trash = (collection: 'entries' | 'creative-seeds', id: number) =>
    payload.update({
      collection,
      id,
      data: { deletedAt: new Date().toISOString() },
      overrideAccess: true,
    })

  describe('trashed documents', () => {
    const trashed = {
      entries: { title: `trashed ${tag}`, kind: 'diary', body: richBody('body') },
      'creative-seeds': { workingQuestion: `trashed ${tag}`, seedType: 'arc' },
    } as const

    it.each(['entries', 'creative-seeds'] as const)(
      'hides trashed %s from agents and shows them to users',
      async (slug) => {
        const doc = await make(slug, trashed[slug])
        await trash(slug, doc.id)
        const query = (user: typeof asAgent | typeof asUser) =>
          payload.find({
            collection: slug,
            where: { id: { equals: doc.id } },
            trash: true,
            user,
            overrideAccess: false,
            depth: 0,
          })

        expect((await query(asAgent)).totalDocs).toBe(0)
        expect((await query(asUser)).docs.map((found) => found.id)).toEqual([doc.id])
      },
    )
  })

  describe('permanent deletes', () => {
    const count = (collection: 'mentions' | 'connections', ids: number[]) =>
      payload
        .count({ collection, where: { id: { in: ids } }, overrideAccess: true })
        .then((result) => result.totalDocs)

    const mention = (entry: number, claim: number) =>
      payload.create({
        collection: 'mentions',
        data: { verbatimExcerpt: `quote ${tag}`, entry, claim, voiceType: 'source' },
        overrideAccess: true,
      })

    it('removes the mentions and connections of a permanently deleted claim', async () => {
      const entry = await make('entries', {
        title: `delete ${tag}`,
        kind: 'diary',
        body: richBody('body'),
      })
      const other = await make('claims', { kind: 'claim', language: 'en', statement: `o ${tag}` })
      const claim = await payload.create({
        collection: 'claims',
        data: { kind: 'claim', language: 'en', statement: `doomed ${tag}` },
        overrideAccess: true,
      })
      const mentioned = await mention(entry.id, claim.id)
      const connection = (sourceClaim: number, type: string, targetClaim: number) =>
        payload.create({
          collection: 'connections',
          data: { sourceClaim, type: type as 'supports', targetClaim },
          overrideAccess: true,
        })
      const outgoing = await connection(claim.id, 'supports', other.id)
      const incoming = await connection(other.id, 'tension', claim.id)

      await payload.delete({ collection: 'claims', id: claim.id, overrideAccess: true })

      expect(await count('mentions', [mentioned.id])).toBe(0)
      expect(await count('connections', [outgoing.id, incoming.id])).toBe(0)
    })

    it('removes the mentions of a permanently deleted entry but not of a trashed one', async () => {
      const claim = await make('claims', { kind: 'claim', language: 'en', statement: `k ${tag}` })
      const entry = await payload.create({
        collection: 'entries',
        data: { title: `gone ${tag}`, kind: 'diary', body: richBody('body') },
        overrideAccess: true,
      })
      const mentioned = await mention(entry.id, claim.id)

      await trash('entries', entry.id)
      expect(await count('mentions', [mentioned.id])).toBe(1)

      await payload.delete({
        collection: 'entries',
        id: entry.id,
        trash: true,
        overrideAccess: true,
      })
      expect(await count('mentions', [mentioned.id])).toBe(0)
    })
  })

  describe('backlinks', () => {
    const ids: Record<string, number> = {}

    beforeAll(async () => {
      const source = await make('sources', { title: `source ${tag}`, type: 'book' })
      const person = await make('people', { name: `person ${tag}` })
      const entry = await make('entries', {
        title: `entry ${tag}`,
        kind: 'diary',
        body: richBody('body'),
        subjects: [
          { relationTo: 'sources', value: source.id },
          { relationTo: 'people', value: person.id },
        ],
      })
      const from = await make('claims', { kind: 'claim', language: 'en', statement: `s ${tag}` })
      const target = await make('claims', { kind: 'claim', language: 'en', statement: `t ${tag}` })
      const mention = await make('mentions', {
        verbatimExcerpt: `quote ${tag}`,
        entry: entry.id,
        claim: from.id,
        voiceType: 'external-person',
        person: person.id,
        source: source.id,
      })
      const lifeEvent = await make('life-events', {
        title: `event ${tag}`,
        sourceEntries: [entry.id],
        people: [person.id],
      })
      const connection = await make('connections', {
        sourceClaim: from.id,
        type: 'supports',
        targetClaim: target.id,
      })
      Object.assign(ids, {
        source: source.id,
        person: person.id,
        entry: entry.id,
        from: from.id,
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

    it('fills the source backlinks', async () => {
      const source = await payload.findByID({
        collection: 'sources',
        id: ids.source ?? 0,
        depth: 0,
        overrideAccess: true,
      })

      expect(joinIds(source.mentions)).toEqual([ids.mention])
      expect(joinIds(source.entries)).toEqual([ids.entry])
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
        id: ids.from ?? 0,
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

  describe('entry body', () => {
    const text = (value: string, format = 0) => ({
      type: 'text',
      version: 1,
      text: value,
      format,
      style: '',
      mode: 'normal',
      detail: 0,
    })
    const block = (type: string, children: unknown[], extra: Record<string, unknown> = {}) => ({
      type,
      version: 1,
      direction: null,
      format: '',
      indent: 0,
      children,
      ...extra,
    })
    const lexical = (...children: unknown[]) => ({ root: block('root', children) }) as never
    const read = (id: number) =>
      payload.findByID({ collection: 'entries', id, overrideAccess: true })
    const base = { title: `body ${tag}`, kind: 'diary' } as const

    it('derives bodyText and a fingerprint that ignore bold, links and heading size', async () => {
      const plain = await make('entries', {
        ...base,
        body: lexical(
          block('heading', [text('عنوان فرعي')], { tag: 'h2' }),
          block('paragraph', [text('نص عادي')]),
        ),
      })
      const styled = await make('entries', {
        ...base,
        body: lexical(
          block('heading', [text('عنوان فرعي', 1)], { tag: 'h3' }),
          block('paragraph', [
            block('link', [text('نص', 2)], { fields: { url: 'https://example.com' } }),
            text(' عادي'),
          ]),
        ),
      })
      const quoted = await make('entries', {
        ...base,
        body: lexical(
          block('heading', [text('عنوان فرعي')], { tag: 'h2' }),
          block('quote', [text('نص عادي')]),
        ),
      })

      const [a, b, c] = await Promise.all([read(plain.id), read(styled.id), read(quoted.id)])
      expect(a.bodyText).toBe('## عنوان فرعي\nنص عادي')
      expect(b.bodyText).toBe(a.bodyText)
      expect(b.processing?.contentFingerprint).toBe(a.processing?.contentFingerprint)
      expect(c.bodyText).toBe('## عنوان فرعي\n> نص عادي')
      expect(c.processing?.contentFingerprint).not.toBe(a.processing?.contentFingerprint)
    })

    it('overwrites a submitted bodyText and follows body changes only', async () => {
      const entry = await make('entries', {
        ...base,
        body: richBody('first'),
        bodyText: 'forged',
      })
      expect((await read(entry.id)).bodyText).toBe('first')

      await payload.update({
        collection: 'entries',
        id: entry.id,
        data: { title: `renamed ${tag}` },
        overrideAccess: true,
      })
      expect((await read(entry.id)).bodyText).toBe('first')

      await payload.update({
        collection: 'entries',
        id: entry.id,
        data: { body: richBody('second') },
        overrideAccess: true,
      })
      expect((await read(entry.id)).bodyText).toBe('second')
    })

    it.each([
      ['whitespace-only', lexical(block('paragraph', [text('   ')]), block('paragraph', []))],
      ['empty heading', lexical(block('heading', [], { tag: 'h2' }))],
      ['empty quote', lexical(block('quote', []))],
      ['not Lexical', 'plain string'],
    ])('rejects a %s body', async (_label, body) => {
      const error = await payload
        .create({
          collection: 'entries',
          data: { ...base, body } as never,
          overrideAccess: true,
        })
        .catch((caught: unknown) => caught)

      expect(error).toBeInstanceOf(ValidationError)
      expect((error as ValidationError).data.errors[0]?.path).toBe('body')
    })

    it('stores a body past the 40,000 character text default', async () => {
      const long = 'ا'.repeat(45_000)
      const entry = await make('entries', { ...base, body: richBody(long) })

      expect((await read(entry.id)).bodyText).toHaveLength(45_000)
    })

    it('files a URL note with its written date', async () => {
      const entry = await make('entries', {
        ...base,
        kind: 'note',
        body: richBody('highlight'),
        sourceUrl: 'https://example.com/post',
        writtenAt: '2024-03-01T00:00:00.000Z',
      })
      const stored = await read(entry.id)

      expect(stored).toMatchObject({
        kind: 'note',
        sourceUrl: 'https://example.com/post',
        writtenAt: '2024-03-01T00:00:00.000Z',
      })
    })

    it('finds an entry by a word of its bodyText in Arabic and English', async () => {
      const entry = await make('entries', {
        ...base,
        title: `search ${tag}`,
        body: richBody('كلمة نادرة وسط النص with rareenglishword inside'),
      })
      const search = async (like: string) =>
        (
          await payload.find({
            collection: 'entries',
            where: { or: [{ title: { like } }, { bodyText: { like } }] },
            user: asUser,
            overrideAccess: false,
            depth: 0,
          })
        ).docs.map((doc) => doc.id)

      expect(await search('نادرة')).toContain(entry.id)
      expect(await search('rareenglishword')).toContain(entry.id)
    })
  })

  describe('correspondence threads', () => {
    const day1 = '2026-01-01T10:00:00.000Z'
    const day2 = '2026-01-02T10:00:00.000Z'
    const thread = (messages: unknown[], extra: Record<string, unknown> = {}) => ({
      title: `thread ${tag}`,
      kind: 'correspondence',
      occurredAt: day1,
      correspondence: { channel: 'email', threadRef: `gmail:thread:${tag}`, messages },
      ...extra,
    })
    const outbound = (body: string, extra: Record<string, unknown> = {}) => ({
      direction: 'outbound',
      sentAt: day1,
      body,
      ...extra,
    })
    const inbound = (from: number, body: string, extra: Record<string, unknown> = {}) => ({
      direction: 'inbound',
      sentAt: day2,
      from,
      body,
      ...extra,
    })
    const read = (id: number) =>
      payload.findByID({ collection: 'entries', id, overrideAccess: true, depth: 0 })
    const readPerson = (id: number) =>
      payload.findByID({ collection: 'people', id, overrideAccess: true, depth: 0 })
    const fail = async (action: Promise<unknown>) =>
      (await action.then(
        () => undefined,
        (error: unknown) => error,
      )) as ValidationError & { status?: number }
    const paths = (error: ValidationError) => error.data.errors.map((issue) => issue.path)
    const create = (data: Record<string, unknown>) =>
      payload.create({ collection: 'entries', data: data as never, overrideAccess: true })
    const sender = async (name: string) =>
      payload.create({
        collection: 'people',
        data: { name: `${name} ${tag}` },
        overrideAccess: true,
      })

    it('keeps a message open when a refresh started before it was reopened', async () => {
      const path = 'correspondence.messages'
      const id = randomUUID()
      const form = {
        data: thread([outbound('hello', { id })]),
        fields: [correspondenceField],
        fieldSchemaMap: undefined,
        permissions: {},
        preferences: { fields: {} },
        req: await createPayloadRequest({ payload, user: asUser }),
        schemaPath: 'entries',
      }
      const initial = await fieldSchemasToFormState({ ...form, renderAllFields: true })
      expect(initial[path]?.rows).toMatchObject([{ id, collapsed: true }])
      const added = randomUUID()
      const refresh = await fieldSchemasToFormState({
        ...form,
        data: thread([outbound('hello', { id }), outbound('new', { id: added })]),
        previousFormState: initial,
        renderAllFields: false,
      })
      const reopened = fieldReducer(initial, {
        type: 'SET_ROW_COLLAPSED',
        path,
        updatedRows: [{ id, collapsed: false }],
      })
      const merged = fieldReducer(reopened, { type: 'MERGE_SERVER_STATE', serverState: refresh })
      expect(merged[path]?.rows).toMatchObject([
        { id, collapsed: false },
        { id: added, collapsed: true },
      ])
    })

    it('rejects a diary entry without text, an empty thread and a blank message', async () => {
      const diary = await fail(
        create({ title: `blank ${tag}`, kind: 'diary', body: richBody('  ') }),
      )
      const empty = await fail(create(thread([])))
      const blank = await fail(create(thread([outbound('   ')])))

      expect(diary).toBeInstanceOf(ValidationError)
      expect(empty).toBeInstanceOf(ValidationError)
      expect(blank).toBeInstanceOf(ValidationError)
      expect(paths(blank).some((path) => path.endsWith('body'))).toBe(true)
    })

    it.each(['invalid', '7/../9', 0, -1, 1.5, 2_147_483_648])(
      'rejects malformed sender %s as a field error',
      async (from) => {
        const error = await fail(create(thread([inbound(0, 'x', { from })])))
        expect(error).toBeInstanceOf(ValidationError)
        expect(paths(error).some((path) => path.endsWith('from'))).toBe(true)
      },
    )

    it('needs an existing person for an inbound message and ignores one on an outbound message', async () => {
      const person = await make('people', { name: `Known ${tag}` })

      const missing = await fail(create(thread([inbound(0, 'x', { from: undefined })])))
      const unknown = await fail(create(thread([inbound(missingId, 'x')])))
      expect(missing).toBeInstanceOf(ValidationError)
      expect(paths(missing).some((path) => path.endsWith('from'))).toBe(true)
      expect(unknown).toBeInstanceOf(ValidationError)

      const stored = await make('entries', thread([outbound('hello', { from: person.id })]))
      expect(
        (await read(stored.id)).correspondence?.messages?.map((message) => message.from),
      ).toEqual([null])
    })

    it('compiles bodyText, adds the senders to subjects and fills their backlinks', async () => {
      const person = await make('people', { name: `Mina ${tag}` })
      const book = await make('sources', { title: `book ${tag}`, type: 'book' })
      const entry = await make(
        'entries',
        thread([outbound('first'), inbound(person.id, 'second')], {
          subjects: [{ relationTo: 'sources', value: book.id }],
        }),
      )

      const stored = await read(entry.id)

      expect(stored.body ?? null).toBeNull()
      expect(stored.bodyText).toBe(
        `[2026-01-01 | outbound | Owner]\nfirst\n\n[2026-01-02 | inbound | Mina ${tag}]\nsecond`,
      )
      expect(stored.subjects).toEqual([
        { relationTo: 'sources', value: book.id },
        { relationTo: 'people', value: person.id },
      ])
      expect(stored.processing?.contentFingerprint).toMatch(/^[0-9a-f]{64}$/)
      expect('attachments' in stored).toBe(false)
      expect(joinIds((await readPerson(person.id)).entries)).toEqual([entry.id])
    })

    it('keeps the messages through a partial update', async () => {
      const person = await make('people', { name: `Partial ${tag}` })
      const entry = await make('entries', thread([inbound(person.id, 'kept')]))

      await payload.update({
        collection: 'entries',
        id: entry.id,
        data: { needsReview: true },
        overrideAccess: true,
      })

      const stored = await read(entry.id)
      expect(stored.needsReview).toBe(true)
      expect(stored.correspondence).toMatchObject({
        channel: 'email',
        threadRef: `gmail:thread:${tag}`,
        messages: [{ direction: 'inbound', from: person.id, body: 'kept' }],
      })
    })

    it('finds the threads of a sender through the message path', async () => {
      const one = await make('people', { name: `One ${tag}` })
      const two = await make('people', { name: `Two ${tag}` })
      const first = await make('entries', thread([inbound(one.id, 'a')]))
      const second = await make('entries', thread([inbound(one.id, 'b'), outbound('c')]))
      await make('entries', thread([inbound(two.id, 'd')]))
      const where = { 'correspondence.messages.from': { equals: one.id } }

      const found = await payload.find({
        collection: 'entries',
        where,
        pagination: false,
        overrideAccess: true,
        depth: 0,
      })

      expect(found.docs.map((doc) => doc.id).sort()).toEqual([first.id, second.id].sort())
      expect(
        (await payload.count({ collection: 'entries', where, overrideAccess: true })).totalDocs,
      ).toBe(2)
    })

    it('checks senders after a concurrent message insertion commits', async () => {
      const person = await make('people', { name: `Concurrent ${tag}` })
      const entry = await make('entries', thread([outbound('first')]))
      const deletion = await duringWrite(
        (req) =>
          txRows(
            req,
            sql`INSERT INTO entries_correspondence_messages (_order, _parent_id, _uuid, direction, from_id, body)
                VALUES (2, ${entry.id}, 'concurrent', 'inbound', ${person.id}, 'second')`,
          ),
        (req) => payload.delete({ collection: 'people', id: person.id, req, overrideAccess: true }),
      )
      expect(deletion).toMatchObject({ status: 'rejected', reason: { status: 409 } })
      expect((await read(entry.id)).correspondence?.messages[1]?.from).toBe(person.id)
    })

    it('refuses to delete a sender, trashed threads included, until the messages name someone else', async () => {
      const keep = await sender('Keep')
      const other = await sender('Other')
      const entry = await create(thread([inbound(keep.id, 'hello')]))
      const refused = await fail(
        payload.delete({ collection: 'people', id: keep.id, overrideAccess: true }),
      )

      expect(refused.status).toBe(409)
      expect((await readPerson(keep.id)).id).toBe(keep.id)
      await payload.update({
        collection: 'entries',
        id: entry.id,
        data: { deletedAt: new Date().toISOString() },
        overrideAccess: true,
      })
      expect(
        (await fail(payload.delete({ collection: 'people', id: keep.id, overrideAccess: true })))
          .status,
      ).toBe(409)

      await payload.update({
        collection: 'entries',
        id: entry.id,
        trash: true,
        data: { correspondence: { messages: [inbound(other.id, 'hello')] } as never },
        overrideAccess: true,
      })
      await payload.delete({ collection: 'people', id: keep.id, overrideAccess: true })

      const trashedEntry = await payload.findByID({
        collection: 'entries',
        id: entry.id,
        trash: true,
        overrideAccess: true,
        depth: 0,
      })
      expect(trashedEntry.subjects).toEqual(
        expect.arrayContaining([{ relationTo: 'people', value: other.id }]),
      )
      await payload.delete({
        collection: 'entries',
        id: entry.id,
        trash: true,
        overrideAccess: true,
      })
      await payload.delete({ collection: 'people', id: other.id, overrideAccess: true })
    })

    const renamePerson = (id: number, name: string, req?: PayloadRequest) =>
      payload.update({ collection: 'people', id, data: { name }, req, overrideAccess: true })

    const importThread = (name: string, threadRef: string, externalId: string) => {
      const message = {
        direction: 'inbound',
        fromKey: nameKey(name),
        sentAt: day2,
        body: 'imported',
        externalId,
      } as const
      return runImport(
        payload,
        {
          people: [{ name, aliases: [], notes: 'filled by import' }],
          sources: [],
          chapters: [],
          lifeEvents: [],
          retiredEntryRefs: [externalId],
          warnings: {},
          entries: [
            {
              importRef: threadRef,
              kind: 'correspondence',
              title: 'Imported',
              language: 'en',
              occurredAt: day1,
              datePrecision: 'exact',
              writtenAt: day2,
              subjects: [],
              needsReview: false,
              correspondence: { channel: 'email', threadRef, messages: [message] },
            },
          ],
        },
        true,
      )
    }

    const saveDuringSenderWrite = async (
      personId: number,
      write: () => Promise<unknown>,
      save: (req: PayloadRequest) => Promise<unknown>,
    ) => {
      const gate = await createPayloadRequest({ payload })
      const editor = await createPayloadRequest({ payload, user: asUser })
      const operations: Promise<PromiseSettledResult<unknown>[]>[] = []
      const start = (operation: Promise<unknown>) =>
        operations.push(Promise.allSettled([operation]))
      let editorPid: number | undefined
      try {
        await inTransaction(gate, async () => {
          await txRows(gate, sql`SELECT id FROM people WHERE id = ${personId} FOR NO KEY UPDATE`)
          start(write())
          const blockedWriter = async () => {
            const { rows } = await txRows<{ pid: number }>(
              gate,
              sql`SELECT pid FROM pg_locks WHERE NOT granted AND pg_backend_pid() = ANY(pg_blocking_pids(pid))`,
            )
            return rows[0]?.pid
          }
          await expect.poll(blockedWriter).toBeDefined()
          start(
            inTransaction(editor, async () => {
              editorPid = await backendPid(editor)
              return save(editor)
            }),
          )
          await expect
            .poll(async () => {
              const { rows } = await txRows(
                gate,
                sql`SELECT 1 FROM pg_locks WHERE pid = ${editorPid ?? null}
              AND NOT granted AND locktype = 'advisory' AND mode = 'ShareLock'
              AND ${await blockedWriter()}::int = ANY(pg_blocking_pids(pid))`,
              )
              return rows.length
            })
            .toBe(1)
        })
      } finally {
        await Promise.all(operations)
      }
      const results = (await Promise.all(operations)).flat()
      return results.map((result) => {
        if (result.status === 'rejected') throw result.reason
        return result.value
      })
    }

    it.each([
      ['rename', 'id'],
      ['rename', 'bulk'],
      ['import', 'id'],
      ['import', 'bulk'],
    ])('saves a thread with an Admin edit lock during %s (%s)', async (writer, path) => {
      const initial = `Initial ${randomUUID()}`
      const person = await make('people', { name: initial })
      const threadRef = `gmail:thread:${randomUUID().replaceAll('-', '')}`
      const externalId = `gmail:msg:${randomUUID().replaceAll('-', '')}`
      const entry = await make('entries', {
        title: 'Original',
        kind: 'correspondence',
        occurredAt: day1,
        correspondence: {
          channel: 'email',
          threadRef,
          messages: [inbound(person.id, 'hello', { externalId })],
        },
        processing: { importRef: threadRef },
      })
      const name = writer === 'rename' ? `Renamed ${tag}` : initial
      const admin = { user: asUser, overrideAccess: false, overrideLock: false }
      const lock = await payload.create({
        collection: 'payload-locked-documents',
        data: {
          document: { relationTo: 'entries', value: entry.id },
          user: { relationTo: 'users', value: userId },
        },
        ...admin,
      })
      const options = { collection: 'entries', data: { needsReview: true }, ...admin } as const
      const [, savedResult] = await saveDuringSenderWrite(
        person.id,
        () =>
          writer === 'rename'
            ? renamePerson(person.id, name)
            : importThread(name, threadRef, externalId),
        (req) =>
          path === 'id'
            ? payload.update({ ...options, id: entry.id, req })
            : payload.update({ ...options, where: { id: { equals: entry.id } }, req }),
      )
      if (path === 'bulk') expect(savedResult).toMatchObject({ errors: [] })
      const saved = await read(entry.id)
      expect(saved.needsReview).toBe(true)
      const body = writer === 'rename' ? 'hello' : 'imported'
      expect(saved.bodyText).toBe(`[2026-01-02 | inbound | ${name}]\n${body}`)
      expect(saved.processing?.contentFingerprint).toBe(contentFingerprint(saved))
      expect(
        (
          await payload.count({
            collection: 'payload-locked-documents',
            where: { id: { equals: lock.id } },
            ...admin,
          })
        ).totalDocs,
      ).toBe(0)
    })

    it.each([
      ['rename', 'id'],
      ['notes', 'id'],
      ['rename', 'bulk'],
      ['notes', 'bulk'],
    ])('keeps the sender name and notes when %s commits first (%s)', async (first, path) => {
      const { id } = await make('people', { name: `Initial ${tag}`, notes: 'original' })
      const entry = await make('entries', thread([inbound(id, 'hello')]))
      const name = `Renamed ${tag}`
      const notes = 'revised'
      const options = { collection: 'people', overrideAccess: true } as const
      const [initial, data] = first === 'rename' ? [{ name }, { notes }] : [{ notes }, { name }]
      const save = await duringWrite(
        (req) => payload.update({ ...options, id, data: initial, req }),
        (req) =>
          path === 'id'
            ? payload.update({ ...options, id, data, req })
            : payload.update({ ...options, where: { id: { equals: id } }, data, req }),
      )
      expect(save?.status).toBe('fulfilled')
      expect(await readPerson(id)).toMatchObject({ name, notes })
      const saved = await read(entry.id)
      expect(saved.bodyText).toBe(`[2026-01-02 | inbound | ${name}]\nhello`)
      expect(saved.processing?.contentFingerprint).toBe(contentFingerprint(saved))
    })

    it('recompiles the latest messages when a rename waits for an edit', async () => {
      const person = await make('people', { name: `Initial ${tag}` })
      const entry = await make('entries', thread([inbound(person.id, 'old')]))
      const rename = await duringWrite(
        (req) =>
          txRows(
            req,
            sql`WITH edited AS (UPDATE entries SET needs_review = true WHERE id = ${entry.id} RETURNING id)
                UPDATE entries_correspondence_messages SET body = 'revised' FROM edited WHERE _parent_id = edited.id`,
          ),
        (req) => renamePerson(person.id, `Renamed ${tag}`, req),
      )
      expect(rename?.status).toBe('fulfilled')
      const saved = await read(entry.id)
      expect(saved.correspondence?.messages[0]?.body).toBe('revised')
      expect(saved.bodyText).toContain(`inbound | Renamed ${tag}]\nrevised`)
      expect(saved.needsReview).toBe(true)
      expect(saved.processing?.contentFingerprint).toBe(contentFingerprint(saved))
    })

    it('keeps both names when two senders in the same thread are renamed concurrently', async () => {
      const one = await make('people', { name: `One ${tag}` })
      const two = await make('people', { name: `Two ${tag}` })
      const entry = await make('entries', thread([inbound(two.id, 'a'), inbound(one.id, 'b')]))
      const rename = await duringWrite(
        (req) => renamePerson(one.id, `First ${tag}`, req),
        (req) => renamePerson(two.id, `Second ${tag}`, req),
      )
      expect(rename?.status).toBe('fulfilled')
      const saved = await read(entry.id)
      expect(saved.bodyText).toBe(
        `[2026-01-02 | inbound | Second ${tag}]\na\n\n[2026-01-02 | inbound | First ${tag}]\nb`,
      )
      expect(saved.processing?.contentFingerprint).toBe(contentFingerprint(saved))
    })

    it.each(['edit', 'partial update', 'new sender'])(
      'compiles the committed sender name when a thread save waits for a rename (%s)',
      async (change) => {
        const person = await make('people', { name: `Initial ${tag}` })
        const first = change === 'new sender' ? outbound('old') : inbound(person.id, 'old')
        const entry = await make('entries', thread([first]))
        const name = `Renamed ${tag}`
        const body = change === 'partial update' ? 'old' : 'revised'
        const save = await duringWrite(
          (req) => renamePerson(person.id, name, req),
          (req) =>
            payload.update({
              req,
              collection: 'entries',
              id: entry.id,
              overrideAccess: true,
              data: {
                needsReview: true,
                ...(change === 'partial update'
                  ? {}
                  : { correspondence: { messages: [inbound(person.id, body)] } as never }),
              },
            }),
        )
        expect(save?.status).toBe('fulfilled')
        const saved = await read(entry.id)
        expect(saved.needsReview).toBe(true)
        expect(saved.correspondence?.messages).toMatchObject([{ from: person.id, body }])
        const bodyText = `[2026-01-02 | inbound | ${name}]\n${body}`
        expect(saved).toMatchObject({
          bodyText,
          processing: { contentFingerprint: contentFingerprint({ ...saved, bodyText }) },
        })
      },
    )

    it('refreshes a new inbound sender when the thread saves before the rename', async () => {
      const person = await make('people', { name: `Initial ${tag}` })
      const entry = await make('entries', thread([outbound('old')]))
      const name = `New sender ${tag}`
      const rename = await duringWrite(
        (req) =>
          payload.update({
            collection: 'entries',
            id: entry.id,
            data: { correspondence: { messages: [inbound(person.id, 'first')] } as never },
            req,
            overrideAccess: true,
          }),
        (req) => renamePerson(person.id, name, req),
      )
      expect(rename?.status).toBe('fulfilled')
      const saved = await read(entry.id)
      expect(saved.bodyText).toBe(`[2026-01-02 | inbound | ${name}]\nfirst`)
      expect(saved.processing?.contentFingerprint).toBe(contentFingerprint(saved))
    })

    it('recompiles live threads after a rename, leaves trashed ones until they are restored', async () => {
      const person = await make('people', { name: `Before ${tag}` })
      const live = await make('entries', thread([inbound(person.id, 'live')]))
      const trashed = await make('entries', thread([inbound(person.id, 'gone')]))
      await trash('entries', trashed.id)
      const before = await read(live.id)
      const trashedBefore = await payload.findByID({
        collection: 'entries',
        id: trashed.id,
        trash: true,
        overrideAccess: true,
        depth: 0,
      })

      await payload.update({
        collection: 'people',
        id: person.id,
        data: { name: `After ${tag}` },
        overrideAccess: true,
      })

      const after = await read(live.id)
      expect(after.bodyText).toContain(`inbound | After ${tag}]`)
      expect(after.processing?.contentFingerprint).not.toBe(before.processing?.contentFingerprint)
      const stillTrashed = await payload.findByID({
        collection: 'entries',
        id: trashed.id,
        trash: true,
        overrideAccess: true,
        depth: 0,
      })
      expect(stillTrashed.bodyText).toBe(trashedBefore.bodyText)

      await payload.update({
        collection: 'entries',
        id: trashed.id,
        trash: true,
        data: { deletedAt: null },
        overrideAccess: true,
      })
      expect((await read(trashed.id)).bodyText).toContain(`inbound | After ${tag}]`)
    })

    it('clears the shape that the entry kind does not use', async () => {
      const person = await make('people', { name: `Switch ${tag}` })
      const entry = await make('entries', thread([inbound(person.id, 'letter')]))

      await payload.update({
        collection: 'entries',
        id: entry.id,
        data: { kind: 'diary', body: richBody('now a diary') },
        overrideAccess: true,
      })
      const diary = await read(entry.id)
      expect(diary.bodyText).toBe('now a diary')
      expect(diary.correspondence?.messages ?? []).toEqual([])
      expect(diary.correspondence?.threadRef ?? null).toBeNull()
      expect(diary.correspondence?.channel ?? null).toBeNull()

      await payload.update({
        collection: 'entries',
        id: entry.id,
        data: {
          kind: 'correspondence',
          correspondence: { channel: 'email', messages: [outbound('back')] } as never,
        },
        overrideAccess: true,
      })
      const again = await read(entry.id)
      expect(again.body ?? null).toBeNull()
      expect(again.bodyText).toContain('outbound | Owner]\nback')
    })
  })

  describe('internal links', () => {
    const textNode = (value: string) => ({
      type: 'text',
      version: 1,
      text: value,
      format: 0,
      style: '',
      mode: 'normal',
      detail: 0,
    })
    const wrap = (type: string, children: unknown[], extra: Record<string, unknown> = {}) => ({
      type,
      version: 1,
      direction: null,
      format: '',
      indent: 0,
      children,
      ...extra,
    })
    const link = (relationTo: string, value: number, label: string) =>
      wrap('link', [textNode(label)], {
        version: 3,
        fields: { linkType: 'internal', newTab: false, doc: { relationTo, value } },
      })
    const bodyWith = (...nodes: unknown[]) =>
      ({ root: wrap('root', [wrap('paragraph', [textNode('see '), ...nodes])]) }) as never
    const read = (id: number) =>
      payload.findByID({ collection: 'entries', id, overrideAccess: true, depth: 0 })
    const linkCount = (body: unknown) => JSON.stringify(body).split('"linkType"').length - 1

    it('adds the linked people and sources to subjects and keeps a manual subject', async () => {
      const manual = await make('people', { name: `Manual ${tag}` })
      const person = await make('people', { name: `Linked ${tag}` })
      const book = await make('sources', { title: `linked book ${tag}`, type: 'book' })
      const entry = await make('entries', {
        title: `linking ${tag}`,
        kind: 'diary',
        body: bodyWith(link('people', person.id, 'p'), link('sources', book.id, 'b')),
        subjects: [{ relationTo: 'people', value: manual.id }],
      })

      expect((await read(entry.id)).subjects).toEqual([
        { relationTo: 'people', value: manual.id },
        { relationTo: 'people', value: person.id },
        { relationTo: 'sources', value: book.id },
      ])
      expect(
        (
          await payload.findByID({
            collection: 'people',
            id: person.id,
            overrideAccess: true,
            depth: 0,
          })
        ).entries?.docs,
      ).toEqual([entry.id])
      expect(
        (
          await payload.findByID({
            collection: 'sources',
            id: book.id,
            overrideAccess: true,
            depth: 0,
          })
        ).entries?.docs,
      ).toEqual([entry.id])
    })

    it('unwraps a link to a deleted person and keeps the text and a later save working', async () => {
      const person = await payload.create({
        collection: 'people',
        data: { name: `Doomed ${tag}` },
        overrideAccess: true,
      })
      const entry = await make('entries', {
        title: `doomed ${tag}`,
        kind: 'diary',
        body: bodyWith(link('people', person.id, 'name')),
      })
      const before = await read(entry.id)

      await payload.delete({ collection: 'people', id: person.id, overrideAccess: true })

      const after = await read(entry.id)
      expect(linkCount(before.body)).toBe(1)
      expect(linkCount(after.body)).toBe(0)
      expect(after.bodyText).toBe(before.bodyText)
      expect(after.subjects ?? []).toEqual([])
      await payload.update({
        collection: 'entries',
        id: entry.id,
        data: { title: `saved ${tag}` },
        overrideAccess: true,
      })
      expect((await read(entry.id)).title).toBe(`saved ${tag}`)
    })

    it('unwraps the latest body after a concurrent edit commits', async () => {
      const target = await payload.create({
        collection: 'life-events',
        data: { title: `Editing ${tag}` },
        overrideAccess: true,
      })
      const citation = link('life-events', target.id, 'event')
      const entry = await make('entries', {
        kind: 'diary',
        title: `Holder ${tag}`,
        body: bodyWith(citation),
      })
      const deletion = await duringWrite(
        (req) =>
          txRows(
            req,
            sql`UPDATE entries SET body = ${JSON.stringify(bodyWith(citation, textNode(' and new text')))}::jsonb WHERE id = ${entry.id}`,
          ),
        (req) =>
          payload.delete({ collection: 'life-events', id: target.id, req, overrideAccess: true }),
      )
      expect(deletion?.status).toBe('fulfilled')
      const latest = await read(entry.id)
      expect(linkCount(latest.body)).toBe(0)
      expect(latest.bodyText).toBe('see event and new text')
    })

    it('unwraps a link to a deleted entry but keeps it while that entry is only trashed', async () => {
      const target = await payload.create({
        collection: 'entries',
        data: { title: `target ${tag}`, kind: 'diary', body: richBody('target') },
        overrideAccess: true,
      })
      const holder = await make('entries', {
        title: `holder ${tag}`,
        kind: 'diary',
        body: bodyWith(link('entries', target.id, 'there')),
      })

      await trash('entries', target.id)
      expect(linkCount((await read(holder.id)).body)).toBe(1)

      await payload.delete({
        collection: 'entries',
        id: target.id,
        trash: true,
        overrideAccess: true,
      })
      const after = await read(holder.id)
      expect(linkCount(after.body)).toBe(0)
      expect(after.bodyText).toBe('see there')
    })
  })

  describe('life profile chapters', () => {
    const save = (chapters: unknown[]) =>
      payload.updateGlobal({
        slug: 'archive-profile',
        data: { chapters } as never,
        overrideAccess: true,
      })

    afterAll(async () => {
      await save([])
    })

    it('stores chapters, an ongoing chapter and a same-day chapter', async () => {
      const profile = await save([
        {
          label: 'الطفولة',
          startDate: '1990-01-01T00:00:00.000Z',
          endDate: '2000-01-01T00:00:00.000Z',
        },
        {
          label: 'Same day',
          startDate: '2001-05-05T08:00:00.000Z',
          endDate: '2001-05-05T00:00:00.000Z',
        },
        { label: 'Now', startDate: '2020-01-01T00:00:00.000Z' },
      ])

      expect(profile.chapters?.map((chapter) => chapter.label)).toEqual([
        'الطفولة',
        'Same day',
        'Now',
      ])
    })

    it('rejects a chapter that ends before it starts', async () => {
      const error = await save([
        {
          label: 'Backwards',
          startDate: '2000-01-02T00:00:00.000Z',
          endDate: '2000-01-01T00:00:00.000Z',
        },
      ]).catch((caught: unknown) => caught)

      expect(error).toBeInstanceOf(ValidationError)
      expect((error as ValidationError).data.errors[0]?.path).toBe('chapters.0.endDate')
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

  describe('claim lexical search', () => {
    it('has trigram GIN indexes on the normalized Arabic text and the English pivot', async () => {
      const { rows } = await payload.db.pool.query<{ indexname: string; indexdef: string }>(
        `SELECT indexname, indexdef FROM pg_indexes
         WHERE indexname LIKE 'claims_search_index_%_trgm_idx' ORDER BY indexname`,
      )

      expect(rows.map((row) => row.indexname)).toEqual([
        'claims_search_index_english_pivot_trgm_idx',
        'claims_search_index_normalized_arabic_trgm_idx',
      ])
      expect(rows[0]?.indexdef).toMatch(/USING gin \(search_index_english_pivot gin_trgm_ops\)/)
      expect(rows[1]?.indexdef).toMatch(/USING gin \(search_index_normalized_arabic gin_trgm_ops\)/)
    })

    it('derives normalizedArabic from the statement on every write and ignores a submitted value', async () => {
      const statement = `إتطردت مِن الشغل ${tag}`
      const claim = await make('claims', {
        kind: 'claim',
        language: 'ar-eg',
        statement,
        searchIndex: { normalizedArabic: 'submitted' },
      })
      expect(claim.searchIndex?.normalizedArabic).toBe(normalizeArabicSearch(statement))

      const changed = `أُطرد ${tag}`
      const updated = await payload.update({
        collection: 'claims',
        id: claim.id,
        data: { statement: changed },
        overrideAccess: true,
      })
      expect(updated.searchIndex?.normalizedArabic).toBe(normalizeArabicSearch(changed))

      const pivoted = await payload.update({
        collection: 'claims',
        id: claim.id,
        data: { searchIndex: { englishPivot: 'fired', normalizedArabic: 'again' } },
        overrideAccess: true,
      })
      expect(pivoted.searchIndex).toMatchObject({
        englishPivot: 'fired',
        normalizedArabic: normalizeArabicSearch(changed),
      })
    })

    it('folds compatibility characters in englishPivot at write time and leaves plain English alone', async () => {
      const claim = await make('claims', {
        kind: 'claim',
        language: 'en',
        statement: `pivot ${tag}`,
        searchIndex: { englishPivot: 'o\uFB03ce' },
      })
      expect(claim.searchIndex?.englishPivot).toBe('office')
      const plain = await payload.update({
        collection: 'claims',
        id: claim.id,
        data: { searchIndex: { englishPivot: 'I got fired from work' } },
        overrideAccess: true,
      })
      expect(plain.searchIndex?.englishPivot).toBe('I got fired from work')
    })
  })
})
