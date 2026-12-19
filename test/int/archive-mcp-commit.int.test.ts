import { describe, expect, it, vi } from 'vitest'

import { sql } from '@payloadcms/db-postgres'

import { archiveMcp } from '../archive-mcp.test-utils'
import { invitationFixture } from '../invitation.test-utils'
import { basis, voyageNetwork } from '../voyage.test-utils'

vi.hoisted(() => {
  process.env.VOYAGE_API_KEY = 'pa-test-key'
  delete process.env.VOYAGE_BASE_URL
})

type Committed = {
  status: string
  skipped?: boolean
  entryId: number
  contentFingerprint: string
  created: {
    claims: Array<{ tempKey: string; id: number }>
    mentions: number[]
    connections: number[]
    lifeEvents: number[]
  }
}
type Failure = { error: string } & Record<string, unknown>

const voyage = voyageNetwork()
const archive = archiveMcp()
const { tag } = archive
const missingId = 2_147_483_647
const lines = [
  'اتطردت من الشغل النهارده',
  'قال لي المدير إنني غير مناسب',
  'I read this in the book',
]

const commit = (args: Record<string, unknown>) =>
  archive.callTool<Committed>('commit_entry_extraction', args)
const fail = (args: Record<string, unknown>) =>
  archive.callTool<Failure>('commit_entry_extraction', args)

const mention = (claim: object, excerpt: string, extra: Record<string, unknown> = {}) => ({
  claim,
  verbatimExcerpt: excerpt,
  voiceType: 'self',
  ...extra,
})

const newClaim = (tempKey: string, extra: Record<string, unknown> = {}) => ({
  tempKey,
  kind: 'claim',
  statement: `${tempKey} statement ${tag}`,
  language: 'en',
  englishPivot: `${tempKey} pivot`,
  ...extra,
})

const snapshot = async () => ({
  claims: await archive.count('claims', { statement: { contains: tag } }),
  mentions: await archive.count('mentions', { 'claim.statement': { contains: tag } }),
  connections: await archive.count('connections', { 'sourceClaim.statement': { contains: tag } }),
  lifeEvents: await archive.count('life-events', { title: { contains: tag } }),
})

const freshEntry = (extra: Record<string, unknown> = {}) => archive.entry(lines.join('\n'), extra)

const versionCount = async (entryId: number) => {
  const { rows } = await archive.payload.db.drizzle.execute<{ n: string }>(
    sql`SELECT count(*)::text AS n FROM _entries_v WHERE parent_id = ${entryId}`,
  )
  return rows[0]?.n
}

describe('invited extraction results', () => {
  const reader = invitationFixture()
  it('returns eligible committed claims and connections through the relay without another embedding', async () => {
    const lines = [
      'I chose early.',
      'I waited for the reply.',
      'The delivery was late.',
      'I had already decided.',
      'I needed a response.',
      'I postponed dispatch.',
    ]
    const entry = await archive.entry(lines.join('\n'))
    const claims = lines.map((line, i) => newClaim('c' + i, { statement: line + ' ' + tag }))
    const connections = lines.map((_, i) => ({
      source: { tempKey: 'c' + i },
      target: { tempKey: 'c' + ((i + 1) % lines.length) },
      type: 'supports',
      rationale: 'Related parts of one sequence ' + i,
      qualification: 'Only this account',
    }))
    const { data } = await commit({
      entryId: entry.id,
      expectedContentFingerprint: entry.fingerprint,
      claimsToCreate: claims,
      connectionsToCreate: connections,
      mentionsToCreate: lines.map((line, i) =>
        mention({ tempKey: 'c' + i }, line, { stance: 'assert' }),
      ),
    })
    expect(data.status).toBe('committed')
    expect(voyage.requests).toHaveLength(1)
    expect(data.created.mentions).toHaveLength(lines.length)
    expect(data.created.connections).toHaveLength(lines.length)
    const relay = await reader.connect({
      mode: 'read',
      entryIds: [entry.id],
      knowledge: ['claims', 'connections'],
    })
    const args = { entryId: entry.id }
    expect((await relay.call('reread_original', args)).structuredContent.passage).toBe(
      lines.join('\n'),
    )
    const derived = async (category: string) =>
      (await relay.call('invited_knowledge', { ...args, category })).structuredContent.items
    const check = async (claimIndices: number[], edgeIndices: number[]) => {
      expect(await derived('claims')).toEqual(
        claimIndices.map((i) => expect.objectContaining({ statement: claims[i]!.statement })),
      )
      expect(await derived('connections')).toEqual(
        edgeIndices.map((i) =>
          expect.objectContaining({
            rationale: connections[i]!.rationale,
            status: 'proposed',
            qualification: connections[i]!.qualification,
            source: expect.objectContaining({ statement: claims[i]!.statement }),
            target: expect.objectContaining({
              statement: claims[(i + 1) % claims.length]!.statement,
            }),
          }),
        ),
      )
    }
    const all = lines.map((_, i) => i)
    await check(all, all)
    const { mentions, connections: edges } = data.created
    await archive.payload.update({
      collection: 'connections',
      id: edges[0]!,
      data: { rationale: 'Changed by owner' },
      overrideAccess: true,
    })
    await check(all, [1, 2, 3, 4, 5])
    await archive.payload.update({
      collection: 'mentions',
      id: mentions[3]!,
      data: { stance: 'hunch' },
      overrideAccess: true,
    })
    await check([0, 1, 2, 4, 5], [1, 4, 5])
    await archive.payload.update({
      collection: 'mentions',
      id: mentions[3]!,
      data: { stance: 'assert' },
      overrideAccess: true,
    })
    await check([0, 1, 2, 4, 5], [1, 4, 5])
    const db = archive.payload.db.drizzle
    await db.execute(
      sql`UPDATE connections SET updated_at=created_at+interval '1 millisecond' WHERE id=${edges[1]}`,
    )
    await check([0, 1, 2, 4, 5], [4, 5])
    await db.execute(
      sql`UPDATE mentions SET updated_at=created_at+interval '1 millisecond' WHERE id=${mentions[5]}`,
    )
    await check([0, 1, 2, 4], [])
    expect((await relay.call('close_invitation')).structuredContent.status).toBe('closed')
    expect(voyage.requests).toHaveLength(1)
  })
})

describe('commit_entry_extraction', () => {
  it('writes claims, embeddings, mentions, connections and a life event in one commit', async () => {
    const entry = await freshEntry({ occurredAt: '2024-05-06T00:00:00.000Z' })
    const source = await archive.make('sources', { title: `book ${tag}`, type: 'book' })
    const person = await archive.make('people', { name: `person ${tag}` })
    const other = await archive.entry('another entry')
    const existing = await archive.make('claims', {
      kind: 'claim',
      language: 'en',
      statement: `existing ${tag}`,
    })
    await archive.make('mentions', {
      verbatimExcerpt: 'another entry',
      entry: other.id,
      claim: existing.id,
      voiceType: 'self',
    })
    const before = await archive.payload.findByID({
      collection: 'entries',
      id: entry.id,
      overrideAccess: true,
      depth: 0,
    })
    const versionsBefore = await versionCount(entry.id)
    const arabic = {
      tempKey: 'a',
      kind: 'claim',
      statement: `اتطردت من الشغل ${tag}`,
      language: 'ar-eg',
      englishPivot: 'I got fired from work',
    }
    const english = newClaim('b')
    voyage.vectors.set(`${arabic.statement}\n${arabic.englishPivot}`, basis(5))
    voyage.vectors.set(`${english.statement}\n${english.englishPivot}`, basis(6))

    const { data } = await commit({
      entryId: entry.id,
      expectedContentFingerprint: entry.fingerprint,
      claimsToCreate: [arabic, english],
      mentionsToCreate: [
        mention({ tempKey: 'a' }, lines[0] ?? ''),
        mention({ tempKey: 'b' }, lines[2] ?? '', { voiceType: 'source', sourceId: source.id }),
        mention({ tempKey: 'b' }, lines[1] ?? '', {
          voiceType: 'external-person',
          personId: person.id,
        }),
      ],
      connectionsToCreate: [
        {
          source: { tempKey: 'a' },
          target: { tempKey: 'b' },
          type: 'supports',
          rationale: 'common prediction',
          qualification: 'limited to this account',
        },
        {
          source: { tempKey: 'a' },
          target: { claimId: existing.id },
          type: 'tension',
          rationale: 'incompatible predictions',
          qualification: 'under matching conditions',
        },
      ],
      lifeEventsToPropose: [
        {
          title: `fired ${tag}`,
          occurredAt: '2024-05-06',
          peopleIds: [person.id],
          dateProvenance: { anchorPhrase: 'اتطردت' },
        },
      ],
    })

    expect(data.status).toBe('committed')
    expect(voyage.requests).toHaveLength(1)
    expect(voyage.requests[0]?.body).toMatchObject({
      input_type: 'document',
      input: [
        `${arabic.statement}\n${arabic.englishPivot}`,
        `${english.statement}\n${english.englishPivot}`,
      ],
    })
    const [first, second] = data.created.claims
    const stored = await archive.payload.findByID({
      collection: 'claims',
      id: first?.id ?? 0,
      overrideAccess: true,
    })
    expect(stored.engine).toMatchObject({
      version: 'archive-v2',
      inputFingerprint: entry.fingerprint,
      idempotencyKey: expect.stringMatching(/^[a-f0-9]{64}$/u),
    })
    expect(stored.searchIndex).toEqual({
      englishPivot: 'I got fired from work',
      normalizedArabic: `اتطردت من الشغل ${tag}`,
      embeddingModel: 'voyage-4-large',
    })
    const { rows } = await archive.payload.db.drizzle.execute<{ id: number; d: number }>(
      sql`SELECT id, (embedding <=> ${JSON.stringify(basis(5))}::vector) AS d FROM claims
        WHERE id IN (${first?.id ?? 0}, ${second?.id ?? 0}) ORDER BY id`,
    )
    expect(rows[0]?.d).toBeCloseTo(0, 6)
    expect(rows[1]?.d).toBeCloseTo(1, 6)
    const mentions = await archive.payload.find({
      collection: 'mentions',
      where: { entry: { equals: entry.id } },
      overrideAccess: true,
      depth: 0,
    })
    expect(mentions.docs.map((doc) => doc.occurredAt)).toEqual([
      '2024-05-06T00:00:00.000Z',
      '2024-05-06T00:00:00.000Z',
      '2024-05-06T00:00:00.000Z',
    ])
    const connections = await archive.payload.find({
      collection: 'connections',
      where: { id: { in: data.created.connections } },
      overrideAccess: true,
      depth: 0,
      sort: 'id',
    })
    expect(connections.docs.map(({ origin, status }) => [origin, status])).toEqual([
      ['intra-entry', 'proposed'],
      ['cross-entry', 'proposed'],
    ])
    const event = await archive.payload.findByID({
      collection: 'life-events',
      id: data.created.lifeEvents[0] ?? 0,
      overrideAccess: true,
      depth: 0,
    })
    expect(event).toMatchObject({
      status: 'proposed',
      sourceEntries: [entry.id],
      people: [person.id],
      datePrecision: 'exact',
    })
    const after = await archive.payload.findByID({
      collection: 'entries',
      id: entry.id,
      overrideAccess: true,
    })
    expect(after.processing?.extractionVersion).toBe('archive-v2')
    expect(Date.parse(after.processing?.lastExtractedAt ?? '')).toBeGreaterThan(0)
    expect(after.processing?.lastExtractedFingerprint).toBe(entry.fingerprint)
    for (const field of ['title', 'body', 'bodyText', 'updatedAt'] as const) {
      expect(after[field]).toEqual(before[field])
    }
    expect(after.processing?.contentFingerprint).toBe(before.processing?.contentFingerprint)
    expect(await versionCount(entry.id)).toBe(versionsBefore)
  })

  it('answers already-extracted on a repeat without calling Voyage, including forced repeats', async () => {
    const entry = await freshEntry()
    const args = {
      entryId: entry.id,
      expectedContentFingerprint: entry.fingerprint,
      claimsToCreate: [newClaim('a')],
      mentionsToCreate: [mention({ tempKey: 'a' }, lines[0] ?? '')],
    }
    expect((await commit(args)).data.status).toBe('committed')
    const afterFirst = await snapshot()
    voyage.requests = []

    const repeat = await commit(args)
    expect(repeat.data).toMatchObject({ status: 'already-extracted', skipped: true })
    expect(await snapshot()).toEqual(afterFirst)
    expect(voyage.requests).toHaveLength(0)

    const forced = await commit({ ...args, forceReextract: true })
    expect(forced.data).toMatchObject({ status: 'already-extracted', skipped: true })
    expect(await snapshot()).toEqual(afterFirst)
    expect(voyage.requests).toHaveLength(0)
  })

  it('refuses a stale fingerprint and writes nothing', async () => {
    const entry = await freshEntry()
    const before = await snapshot()
    const { data } = await fail({
      entryId: entry.id,
      expectedContentFingerprint: 'f'.repeat(64),
      claimsToCreate: [newClaim('a')],
      mentionsToCreate: [mention({ tempKey: 'a' }, lines[0] ?? '')],
    })
    expect(data).toEqual({ error: 'fingerprint-mismatch', currentFingerprint: entry.fingerprint })
    expect(voyage.requests).toHaveLength(0)
    expect(await snapshot()).toEqual(before)
  })

  it('answers a trashed entry and a missing one identically', async () => {
    const trashed = await freshEntry()
    await archive.trash(trashed.id)
    const args = { expectedContentFingerprint: trashed.fingerprint }
    const gone = await fail({ ...args, entryId: trashed.id })
    const missing = await fail({ ...args, entryId: missingId })
    expect(gone).toEqual(missing)
    expect(gone.data).toEqual({ error: 'entry-not-found' })
  })

  it('names the excerpt that is not in the entry and writes nothing', async () => {
    const entry = await freshEntry()
    const before = await snapshot()
    const { data } = await fail({
      entryId: entry.id,
      expectedContentFingerprint: entry.fingerprint,
      claimsToCreate: [newClaim('a')],
      mentionsToCreate: [
        mention({ tempKey: 'a' }, lines[0] ?? ''),
        mention({ tempKey: 'a' }, 'never written here'),
        mention({ tempKey: 'a' }, lines[2] ?? ''),
      ],
    })
    expect(data).toMatchObject({
      error: 'invalid-batch',
      invalidExcerpts: [{ index: 1, excerpt: 'never written here' }],
    })
    expect(voyage.requests).toHaveLength(0)
    expect(await snapshot()).toEqual(before)
  })

  it('reports structural problems of the batch', async () => {
    const entry = await freshEntry()
    const { data } = await fail({
      entryId: entry.id,
      expectedContentFingerprint: entry.fingerprint,
      claimsToCreate: [newClaim('a'), newClaim('a'), newClaim('lonely')],
      mentionsToCreate: [
        mention({ tempKey: 'a' }, lines[0] ?? '', { sourceId: 1 }),
        mention({ tempKey: 'ghost' }, lines[1] ?? ''),
      ],
      connectionsToCreate: [
        {
          source: { tempKey: 'a' },
          target: { tempKey: 'a' },
          type: 'supports',
          rationale: 'common prediction',
          qualification: 'limited to this account',
        },
      ],
    })
    const problems = data.problems as Array<{ code: string }>
    expect(problems.map(({ code }) => code).toSorted()).toEqual([
      'claim-without-mention',
      'duplicate-temp-key',
      'self-loop',
      'unknown-temp-key',
      'voice-mismatch',
    ])
    expect(voyage.requests).toHaveLength(0)
  })

  it('lists every unknown reference', async () => {
    const entry = await freshEntry()
    const { data } = await fail({
      entryId: entry.id,
      expectedContentFingerprint: entry.fingerprint,
      claimsToCreate: [newClaim('a')],
      mentionsToCreate: [
        mention({ tempKey: 'a' }, lines[0] ?? ''),
        mention({ claimId: missingId }, lines[1] ?? ''),
        mention({ tempKey: 'a' }, lines[2] ?? '', { voiceType: 'source', sourceId: missingId }),
        mention({ tempKey: 'a' }, lines[2] ?? '', {
          voiceType: 'external-person',
          personId: missingId,
        }),
      ],
      lifeEventsToPropose: [
        {
          title: `x ${tag}`,
          dateProvenance: { anchorPhrase: 'اتطردت' },
          peopleIds: [missingId - 1],
        },
      ],
    })
    expect(data.unknownReferences).toEqual(
      expect.arrayContaining([
        { collection: 'claims', id: missingId },
        { collection: 'sources', id: missingId },
        { collection: 'people', id: missingId },
        { collection: 'people', id: missingId - 1 },
      ]),
    )
    expect(voyage.requests).toHaveLength(0)
  })

  it('rolls everything back when a connection is invalid, after embedding once', async () => {
    const entry = await freshEntry()
    const other = await archive.entry('elsewhere')
    const existing = await archive.make('claims', {
      kind: 'claim',
      language: 'en',
      statement: `source-voiced ${tag}`,
    })
    const source = await archive.make('sources', { title: `rollback ${tag}`, type: 'book' })
    await archive.make('mentions', {
      verbatimExcerpt: 'elsewhere',
      entry: other.id,
      claim: existing.id,
      voiceType: 'source',
      source: source.id,
    })
    const before = await snapshot()
    const { data } = await fail({
      entryId: entry.id,
      expectedContentFingerprint: entry.fingerprint,
      claimsToCreate: [newClaim('a')],
      mentionsToCreate: [mention({ tempKey: 'a' }, lines[0] ?? '')],
      connectionsToCreate: [
        {
          source: { tempKey: 'a' },
          target: { claimId: existing.id },
          type: 'evolves-from',
          rationale: 'later change',
          qualification: 'dates require verification',
        },
      ],
      lifeEventsToPropose: [
        { title: `rolled back ${tag}`, dateProvenance: { anchorPhrase: 'اتطردت' } },
      ],
    })
    expect(data.error).toBe('validation-failed')
    expect(voyage.requests).toHaveLength(1)
    expect(await snapshot()).toEqual(before)
    const stored = await archive.payload.findByID({
      collection: 'entries',
      id: entry.id,
      overrideAccess: true,
    })
    expect(stored.processing?.lastExtractedFingerprint ?? null).toBeNull()
  })

  it('isolates the transaction of each call in a JSON-RPC batch', async () => {
    const good = await freshEntry()
    const bad = await freshEntry()
    const other = await archive.entry('elsewhere')
    const existing = await archive.make('claims', {
      kind: 'claim',
      language: 'en',
      statement: `source-voiced ${tag}`,
    })
    const source = await archive.make('sources', { title: `batch ${tag}`, type: 'book' })
    await archive.make('mentions', {
      verbatimExcerpt: 'elsewhere',
      entry: other.id,
      claim: existing.id,
      voiceType: 'source',
      source: source.id,
    })
    const [ok, failed] = await archive.callBatch<Committed & Failure>([
      {
        name: 'commit_entry_extraction',
        args: {
          entryId: good.id,
          expectedContentFingerprint: good.fingerprint,
          claimsToCreate: [newClaim('good')],
          mentionsToCreate: [mention({ tempKey: 'good' }, lines[0] ?? '')],
        },
      },
      {
        name: 'commit_entry_extraction',
        args: {
          entryId: bad.id,
          expectedContentFingerprint: bad.fingerprint,
          claimsToCreate: [newClaim('bad')],
          mentionsToCreate: [mention({ tempKey: 'bad' }, lines[0] ?? '')],
          connectionsToCreate: [
            {
              source: { tempKey: 'bad' },
              target: { claimId: existing.id },
              type: 'evolves-from',
              rationale: 'later change',
              qualification: 'dates require verification',
            },
          ],
        },
      },
    ])
    expect(ok?.isError).toBe(false)
    expect(failed?.data.error).toBe('validation-failed')
    const claimId = ok?.data.created.claims[0]?.id ?? 0
    const { rows } = await archive.payload.db.drizzle.execute<{ dimensions: number }>(
      sql`SELECT vector_dims(embedding) AS dimensions FROM claims WHERE id = ${claimId}`,
    )
    expect(rows[0]?.dimensions).toBe(1024)
    expect(await archive.count('mentions', { claim: { equals: claimId } })).toBe(1)
    const stored = async (id: number) =>
      (
        await archive.payload.findByID({
          collection: 'entries',
          id,
          overrideAccess: true,
        })
      ).processing?.lastExtractedFingerprint ?? null
    expect(await stored(good.id)).toBe(good.fingerprint)
    expect(await stored(bad.id)).toBeNull()
    expect(await archive.count('claims', { statement: { contains: `bad statement ${tag}` } })).toBe(
      0,
    )
    expect(
      await archive.count('mentions', { 'claim.statement': { contains: `bad statement ${tag}` } }),
    ).toBe(0)
  })

  it('reports a Voyage 401 without writing', async () => {
    const entry = await freshEntry()
    voyage.statuses = [{ status: 401 }]
    const before = await snapshot()
    const { data } = await fail({
      entryId: entry.id,
      expectedContentFingerprint: entry.fingerprint,
      claimsToCreate: [newClaim('a')],
      mentionsToCreate: [mention({ tempKey: 'a' }, lines[0] ?? '')],
    })
    expect(data).toMatchObject({ error: 'embedding-failed', status: 401 })
    expect(await snapshot()).toEqual(before)
  })

  it('creates the claims once when two identical commits race', async () => {
    const entry = await freshEntry()
    const args = {
      entryId: entry.id,
      expectedContentFingerprint: entry.fingerprint,
      claimsToCreate: [newClaim('race')],
      mentionsToCreate: [mention({ tempKey: 'race' }, lines[0] ?? '')],
    }
    const before = await snapshot()
    const results = await Promise.all([commit(args), commit(args)])
    expect(results.map(({ data }) => data.status).toSorted()).toEqual([
      'already-extracted',
      'committed',
    ])
    expect((await snapshot()).claims).toBe(before.claims + 1)
  })

  it.each([
    [
      'retrieve with limitPerLane 99',
      'retrieve_claim_candidates',
      { queryText: 'x', limitPerLane: 99 },
    ],
    [
      'commit without entryId',
      'commit_entry_extraction',
      { expectedContentFingerprint: 'a'.repeat(64) },
    ],
  ])('rejects invalid input: %s', async (_name, tool, args) => {
    const result = await archive.callTool(tool, args)
    expect(result.isError).toBe(true)
    expect(result.text).toMatch(/^Input validation error/)
    expect(voyage.requests).toHaveLength(0)
  })

  it('commits a batch with no claims without calling Voyage and marks the fingerprint', async () => {
    const entry = await freshEntry()
    const { data } = await commit({
      entryId: entry.id,
      expectedContentFingerprint: entry.fingerprint,
    })
    expect(data.status).toBe('committed')
    expect(voyage.requests).toHaveLength(0)
    const stored = await archive.payload.findByID({
      collection: 'entries',
      id: entry.id,
      overrideAccess: true,
    })
    expect(stored.processing?.lastExtractedFingerprint).toBe(entry.fingerprint)
  })
})
