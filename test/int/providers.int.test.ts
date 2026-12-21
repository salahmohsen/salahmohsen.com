import { randomBytes, randomUUID } from 'node:crypto'
import {
  createPayloadRequest,
  handleEndpoints,
  initTransaction,
  killTransaction,
  type PayloadRequest,
} from 'payload'
import { expect, it } from 'vitest'

import { shareSenderNames } from '@/modules/archive/collections/entry-links'
import type { RecordInput } from '@/modules/archive/collections/providers/catalog'
import { bookWork } from '@/modules/archive/collections/providers/lookup'
import { reconcile } from '@/modules/archive/collections/providers/reconcile'
import { parsePage } from '@/modules/archive/collections/providers/trakt'
import { credentialStore } from '@/modules/archive/collections/providers/trakt-auth'
import { goodreadsPlan } from '@/modules/archive/server/goodreads'
import { plainTextToLexical } from '@/modules/archive/model/entry-text'

import { archiveMcp } from '../archive-mcp.test-utils'

const archive = archiveMcp()

const isolated = async (run: (req: PayloadRequest) => Promise<void>) => {
  const req = await createPayloadRequest({ payload: archive.payload })
  await initTransaction(req)
  try {
    await shareSenderNames(req)
    await run(req)
  } finally {
    await killTransaction(req)
  }
}

const origin = process.env.SERVER_URL ?? 'http://localhost'
const post = (action: object, authorization = '', path = '/providers', site = origin) =>
  handleEndpoints({
    config: archive.sanitized,
    request: new Request(origin + '/api/archive' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', origin: site, authorization },
      body: JSON.stringify(action),
    }),
  })

it('allows only same-origin owners to query catalog and denies unsigned scheduling', async () => {
  const query = { action: 'local', query: archive.tag, type: 'book' }
  expect((await post(query)).status).toBe(403)
  expect((await post(query, 'agents API-Key ' + archive.agentKey)).status).toBe(403)
  expect((await post({}, '', '/providers/run')).status).toBe(403)
  const data = { email: archive.tag + '@example.org', password: randomUUID() }
  const { payload } = archive
  const user = await payload.create({ collection: 'users', overrideAccess: true, data })
  try {
    const jwt = 'JWT ' + (await payload.login({ collection: 'users', data })).token
    await archive.make('sources', { type: 'book', title: archive.tag })
    expect((await post(query, jwt, '/providers', 'https://other.invalid')).status).toBe(403)
    const response = await post(query, jwt)
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    expect(await response.json()).toMatchObject({ results: [{ title: archive.tag }] })
    expect((await post({ action: 'sync', token: 'unexpected' }, jwt)).status).toBe(400)
    const status = await post({ action: 'status' }, jwt)
    expect(status.status).toBe(200)
    expect(await status.json()).toMatchObject({ state: 'unconfigured' })
    const books = await post({ action: 'books', enabled: false }, jwt)
    expect(await books.json()).toMatchObject({ enabled: false, configured: false })
    expect((await post(query, jwt)).status).toBe(200)
    expect(
      (await post({ action: 'books', enabled: true }, 'agents API-Key ' + archive.agentKey)).status,
    ).toBe(403)
    expect(await (await post({ action: 'books', enabled: true }, jwt)).json()).toMatchObject({
      enabled: true,
    })
  } finally {
    await payload.kv.delete('archive:books:disabled')
    await payload.delete({ collection: 'users', id: user.id, overrideAccess: true })
  }
})

it('protects synthetic token pairs at rest and binds them to the registered application', async () => {
  const { payload } = archive
  const slot = 'archive:trakt:session'
  expect(await payload.kv.has(slot)).toBe(false)
  const key = randomBytes(32).toString('hex')
  const store = credentialStore(payload, key, 'synthetic')
  try {
    const pair = {
      state: 'authorized',
      access_token: randomUUID(),
      refresh_token: randomUUID(),
      expires_in: 100,
      created_at: 1,
    } as const
    await store.save(pair)
    const stored = await payload.kv.get<string>(slot)
    expect(stored).not.toContain(pair.refresh_token)
    expect((await store.load()).state).toBe('authorized')
    await expect(credentialStore(payload, key, 'other').load()).rejects.toThrow()
  } finally {
    await payload.kv.delete(slot)
  }
})

const snapshot = (rating: number) => {
  const ids = { trakt: 532141, tmdb: 989443 }
  const show = { title: 'Synthetic series ' + archive.tag, ids }
  const movie = { title: 'Synthetic film ' + archive.tag, ids }
  const episode = { title: 'Pilot', season: 0, number: 2, ids }
  const season = { number: 0, ids }
  const rated_at = '2023-10-01T12:00:00Z'
  const plays = [1, 2].map((id) => ({ id, type: 'episode', show, episode, watched_at: rated_at }))
  const targets = {
    show: { show },
    movie: { movie },
    episode: { show, episode },
    season: { show, season },
  }
  const ratings = Object.entries(targets).flatMap(([type, media]) =>
    parsePage(
      JSON.stringify([{ type, ...media, rated_at, rating }]),
      ('ratings/' + type + 's') as Parameters<typeof parsePage>[1],
    ),
  )
  return [...parsePage(JSON.stringify(plays), 'history'), ...ratings]
}

it('keeps rewatches and scoped ratings, updates in place and preserves owner edits and Entry links', () =>
  isolated(async (req) => {
    const options = { req, depth: 0, overrideAccess: true }
    const sync = (records: RecordInput[], apply = true) =>
      reconcile(req, { records, apply, origin: 'trakt', full: true })
    const preview = await sync(snapshot(6), false)
    expect(preview.encounters.created).toBe(6)
    expect(preview.sourceIds).toEqual([])
    const movie = snapshot(6).find((row) => row.work.type === 'film')!.work
    const { id } = await req.payload.create({
      collection: 'sources',
      data: { type: 'film', title: 'Renamed', identifiers: movie.identifiers },
      ...options,
    })
    const manual = await req.payload.create({
      collection: 'encounters',
      data: {
        source: id,
        activity: 'watched',
        origin: 'manual',
        datePrecision: 'exact',
        occurredAt: '2023-10-01T00:00:00Z',
      },
      ...options,
    })
    const possible = await sync([
      {
        work: movie,
        events: [
          {
            activity: 'watched',
            occurredAt: '2023-10-01T12:00:00Z',
            externalEventKey: 'history:99',
          },
        ],
      },
    ])
    expect(possible.review).toMatchObject([
      { reason: 'possible-duplicate', candidates: [manual.id] },
    ])
    const first = await sync(snapshot(6))
    expect(first.sources.created).toBe(1)
    expect(first.encounters.created).toBe(6)
    expect((await sync(snapshot(6))).encounters.unchanged).toBe(6)
    const where = { source: { in: first.sourceIds } }
    const { docs } = await req.payload.find({ collection: 'encounters', where, ...options })
    const special = docs.find((item) => item.ratingScope === 'episode')!
    expect(special).toMatchObject({ seasonNumber: 0, episodeNumber: 2, episodeTitle: 'Pilot' })
    expect(docs.filter((item) => item.ratingScope === 'work')).toHaveLength(2)
    expect(docs.filter((item) => item.ratingScope === 'season')).toHaveLength(1)
    const entry = await req.payload.create({
      collection: 'entries',
      data: {
        title: archive.tag,
        kind: 'note',
        body: plainTextToLexical('Synthetic') as never,
        encounters: [special.id],
      },
      ...options,
    })
    await req.payload.update({
      collection: 'encounters',
      id: special.id,
      data: { rating: 9 },
      ...options,
    })
    const changed = await sync(snapshot(7))
    expect(changed.encounters.updated).toBe(3)
    expect(changed.review).toMatchObject([{ reason: 'local-change', candidates: [special.id] }])
    expect((await sync([])).missing).toContain(special.id)
    await req.payload.update({
      collection: 'sources',
      id,
      data: { identifiers: { tmdbMovieId: '997117' } },
      ...options,
    })
    const held = await sync(snapshot(7), false)
    expect(held.review.some((row) => row.candidates.includes(id) && !row.key)).toBe(true)
    expect(held.missing).not.toContain(
      docs.find((event) => event.source === id && event.origin === 'trakt')!.id,
    )
    expect((await req.payload.findByID({ collection: 'sources', id, ...options })).title).toBe(
      'Renamed',
    )
    expect(
      await req.payload.findByID({ collection: 'encounters', id: special.id, ...options }),
    ).toMatchObject({ rating: 9 })
    expect(
      (await req.payload.findByID({ collection: 'entries', id: entry.id, ...options })).encounters,
    ).toEqual([special.id])
  }))

it('holds uncertain editions, attaches only after selection and preserves existing metadata', () =>
  isolated(async (req) => {
    const title = 'Synthetic ' + archive.tag
    const options = { req, depth: 0, overrideAccess: true }
    const source = await req.payload.create({
      collection: 'sources',
      data: { title, type: 'book', creator: 'Owner edit' },
      ...options,
    })
    const work = bookWork({
      id: 'new_edition',
      volumeInfo: {
        title,
        authors: ['Other'],
        industryIdentifiers: [{ type: 'ISBN_10', identifier: '080442957X' }],
      },
    })
    const records = [{ work, events: [] }]
    expect((await reconcile(req, { records, apply: true })).review[0]?.reason).toBe('title-only')
    await reconcile(req, { records, selection: source.id, apply: true })
    const plan = goodreadsPlan(
      'Book Id,Title,ISBN13,My Rating,Read Count\n217,Alternate,9780804429573,4.5,2',
    )
    const batch = { records: plan.records, apply: true, origin: 'goodreads' } as const
    expect((await reconcile(req, batch)).encounters.created).toBe(3)
    expect((await reconcile(req, batch)).encounters.unchanged).toBe(3)
    const saved = await req.payload.findByID({ collection: 'sources', id: source.id, ...options })
    expect(saved).toMatchObject({
      title,
      creator: 'Owner edit',
      identifiers: { googleBooksId: 'new_edition', goodreadsBookId: '217' },
      provenance: [{ provider: 'google-books' }, { provider: 'goodreads' }],
    })
  }))

it('rejects unauthorized capture and rolls back a log if its reflection fails', async () => {
  const { payload, tag } = archive
  const date = '2025-02-12'
  const { id: source } = await archive.make('sources', { type: 'book', title: tag + ' edition' })
  const log = { action: 'log', date, source }
  const capture = (input: object, auth = '', site = origin) => post(input, auth, '/capture', site)
  expect((await capture(log)).status).toBe(403)
  expect((await capture(log, 'agents API-Key ' + archive.agentKey)).status).toBe(403)
  const data = { email: 'capture-' + tag + '@example.org', password: randomUUID() }
  const owner = await archive.make('users', data)
  try {
    const jwt = 'JWT ' + (await payload.login({ collection: 'users', data })).token
    expect((await capture(log, jwt, 'https://other.invalid')).status).toBe(403)
    expect((await capture({ ...log, origin: 'trakt' }, jwt)).status).toBe(400)
    const writing = { title: tag, language: 'mixed', body: '\u200b' }
    expect((await capture({ ...log, writing }, jwt)).status).toBe(422)
    expect(await archive.count('encounters', { source: { equals: source } })).toBe(0)
    const movie = await archive.make('sources', { type: 'film', title: tag + ' film' })
    expect((await capture({ ...log, source: movie.id }, jwt)).status).toBe(422)
    const watched = await archive.make('encounters', {
      source: movie.id,
      origin: 'trakt',
      datePrecision: 'exact',
      occurredAt: date,
      activity: 'watched',
    })
    const response = await capture(
      {
        action: 'reflect',
        date,
        encounter: watched.id,
        writing: { ...writing, body: 'Synthetic · مثال' },
      },
      jwt,
    )
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toContain('no-store')
    const { entry } = await response.json()
    const saved = await payload.findByID({
      collection: 'entries',
      id: entry,
      depth: 0,
      overrideAccess: true,
    })
    expect(saved.encounters).toEqual([watched.id])
    expect(saved).toMatchObject({ writtenAt: null, occurredAt: date + 'T00:00:00.000Z' })
    expect(saved.subjects).toEqual([{ relationTo: 'sources', value: movie.id }])
    expect(await archive.count('encounters', { source: { equals: movie.id } })).toBe(1)
    await payload.delete({ collection: 'encounters', id: watched.id, overrideAccess: true })
  } finally {
    await payload.delete({ collection: 'users', id: owner.id, overrideAccess: true })
  }
})

it('dates only new writing by server time and preserves historical and unknown dates on edits', async () => {
  const { payload, tag } = archive
  const data = { email: tag + '-writer@example.org', password: randomUUID() }
  const owner = await archive.make('users', data)
  try {
    const jwt = 'JWT ' + (await payload.login({ collection: 'users', data })).token
    const write = async (writtenAt: string | null, date?: string) => {
      const writing = { body: 'بكرة ممكن نزرع نعناع.', language: 'ar-eg', title: tag, writtenAt }
      const response = await post({ action: 'write', kind: 'note', writing, date }, jwt, '/capture')
      expect(response.status).toBe(200)
      const { entry } = await response.json()
      return payload.findByID({ collection: 'entries', id: entry, overrideAccess: true })
    }
    const start = Date.now()
    const fresh = await write('now')
    expect(Date.parse(fresh.writtenAt!)).toBeGreaterThanOrEqual(start)
    expect(Date.parse(fresh.writtenAt!)).toBeLessThanOrEqual(Date.now())
    expect(fresh).toMatchObject({ occurredAt: null, datePrecision: 'undated' })
    const past = await write('2020-03-12', '2016-02-01')
    expect(past).toMatchObject({
      writtenAt: '2020-03-12T00:00:00.000Z',
      occurredAt: '2016-02-01T00:00:00.000Z',
      datePrecision: 'exact',
    })
    const unknown = await write(null, '2015-08-01')
    expect(unknown.writtenAt).toBeNull()
    for (const { id, writtenAt, occurredAt } of [fresh, past, unknown]) {
      const edited = await payload.update({
        collection: 'entries',
        id,
        overrideAccess: true,
        data: { title: tag + ' edited' },
      })
      expect(edited).toMatchObject({ writtenAt, occurredAt })
    }
    await payload.update({
      collection: 'entries',
      id: fresh.id,
      overrideAccess: true,
      data: { writtenAt: '2025-12-31T22:05:00Z' },
    })
    const shelf = await post({ pin: fresh.id, date: '2026-01-01' }, jwt, '/browse')
    expect(await shelf.json()).toMatchObject({
      items: [{ id: fresh.id, date: '2026-01-01', precision: 'exact' }],
      years: { '2026': 1 },
    })
  } finally {
    await payload.delete({ collection: 'users', id: owner.id, overrideAccess: true })
  }
})

it('restricts browsing and contextual comparisons to same-origin owners and current passages', async () => {
  const { payload, tag, make, entry } = archive
  const data = { email: tag + '-reader@example.org', password: randomUUID() }
  const user = await payload.create({ collection: 'users', overrideAccess: true, data })
  try {
    const jwt = 'JWT ' + (await payload.login({ collection: 'users', data })).token
    const title = 'مَسَاحة ' + tag
    const quote = 'exact passage'
    const a = await entry('before ' + quote + ' after', { title, occurredAt: '2024-01-01' })
    const b = await entry('then ' + quote)
    const request = { entry: a.id, compare: false }
    for (const path of ['/browse', '/reading']) {
      expect((await post(request, '', path)).status).toBe(403)
      expect((await post(request, 'agents API-Key ' + archive.agentKey, path)).status).toBe(403)
      expect((await post(request, jwt, path, 'https://elsewhere.invalid')).status).toBe(403)
    }
    const find = (query: string) => post({ query }, jwt, '/browse')
    const result = await find('مساحة ' + tag)
    expect(result.headers.get('cache-control')).toContain('no-store')
    expect(await result.json()).toMatchObject({ total: 1, items: [{ id: a.id, title }] })
    const secret = 'sentinel-' + tag
    const mail = await make('entries', {
      kind: 'correspondence',
      title: 'thread ' + tag,
      occurredAt: '2099-01-02',
      correspondence: {
        channel: 'email',
        messages: [{ direction: 'outbound', sentAt: '2099-01-02', body: secret }],
      },
    })
    const recent = await handleEndpoints({
      config: archive.sanitized,
      request: new Request(origin + '/api/archive/browse', { headers: { authorization: jwt } }),
    })
    expect(recent.status).toBe(200)
    const initial = await recent.json()
    expect(initial.items).not.toContainEqual(expect.objectContaining({ kind: 'correspondence' }))
    expect(JSON.stringify(initial)).not.toContain(secret)
    expect(await (await find(secret)).json()).toMatchObject({ total: 0 })
    expect(await (await find('thread ' + tag)).json()).toMatchObject({
      items: [{ id: mail.id, excerpt: '' }],
    })
    const side = async (item: typeof a) => {
      const claim = await make('claims', {
        statement: tag + item.id,
        language: 'en',
        kind: 'claim',
      })
      await make('mentions', {
        entry: item.id,
        claim: claim.id,
        voiceType: 'self',
        stance: 'hunch',
        verbatimExcerpt: quote,
        engine: { inputFingerprint: item.fingerprint },
      })
      return claim.id
    }
    const left = await side(a)
    const right = await side(b)
    const edge = await make('connections', {
      sourceClaim: left,
      targetClaim: right,
      type: 'tension',
      qualification: 'Different days',
    })
    const read = async (compare: boolean) =>
      (await post({ ...request, compare }, jwt, '/reading')).json()
    expect(await read(false)).toMatchObject({ linked: true, text: 'before ' + quote + ' after' })
    expect(await read(true)).toMatchObject([
      {
        id: edge.id,
        left: { quote, context: 'before ' + quote + ' after' },
        right: { entry: b.id },
        qualification: 'Different days',
      },
    ])
    await payload.update({
      collection: 'connections',
      id: edge.id,
      data: { status: 'dismissed' },
      overrideAccess: true,
    })
    expect(await read(false)).toMatchObject({ linked: false })
    await payload.update({
      collection: 'connections',
      id: edge.id,
      data: { status: 'confirmed' },
      overrideAccess: true,
    })
    await payload.update({
      collection: 'entries',
      id: b.id,
      data: { body: plainTextToLexical('changed ' + quote) as never },
      overrideAccess: true,
    })
    expect(await read(true)).toEqual([])
    await archive.trash(a.id)
    expect((await post(request, jwt, '/reading')).status).toBe(404)
    expect(await (await find('مساحة ' + tag)).json()).toMatchObject({ total: 0 })
  } finally {
    await payload.delete({ collection: 'users', id: user.id, overrideAccess: true })
  }
})
