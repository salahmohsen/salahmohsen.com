import { sql } from '@payloadcms/db-postgres'
import { describe, expect, it, vi } from 'vitest'

import { archiveMcp } from '../archive-mcp.test-utils'
import { voyageNetwork } from '../voyage.test-utils'

vi.hoisted(() => {
  process.env.VOYAGE_API_KEY = 'pa-test-key'
  delete process.env.VOYAGE_BASE_URL
})

type SeedView = {
  id: number
  seedType: string
  score: number | null
  lastActivityAt: string | null
  workingQuestion: string
  structuralQuestions: string[]
  claimIds: number[]
  connectionIds: number[]
  sourceIds: number[]
  evidence: Array<{ mentionId: number; entryId: number; verbatimExcerpt: string }>
}
type Scored = {
  createdSeedIds: number[]
  refreshedSeedIds: number[]
  unchanged: number
  skippedCurated: number
  seeds: SeedView[]
}

voyageNetwork()
const archive = archiveMcp()
const { tag } = archive

const score = (limit = 20) => archive.callTool<Scored>('score_creative_seeds', { limit })

const claim = async (name: string) =>
  (
    await archive.make('claims', {
      kind: 'claim',
      language: 'en',
      statement: `${name} ${tag}`,
    })
  ).id

const mention = async (claimId: number, date: string, extra: Record<string, unknown> = {}) => {
  const { id: entry } = await archive.entry(`entry for ${claimId} on ${date}`)
  return archive.make('mentions', {
    verbatimExcerpt: `excerpt ${claimId} ${date} ${tag}`,
    entry,
    claim: claimId,
    voiceType: 'self',
    occurredAt: date,
    ...extra,
  })
}

const edge = async (source: number, type: string, target: number, status = 'proposed') =>
  (
    await archive.make('connections', {
      sourceClaim: source,
      targetClaim: target,
      type,
      status,
    })
  ).id

const seedsOf = async (claimId: number) =>
  (
    await archive.payload.find({
      collection: 'creative-seeds',
      where: { claims: { in: [claimId] } },
      trash: true,
      pagination: false,
      depth: 0,
      overrideAccess: true,
    })
  ).docs

const seedOf = async (claimId: number, type?: string) => {
  const found = (await seedsOf(claimId)).filter((seed) => !type || seed.seedType === type)
  return found[0]
}

const versions = async (seedId: number) => {
  const { rows } = await archive.payload.db.drizzle.execute<{ n: string }>(
    sql`SELECT count(*)::text AS n FROM _creative_seeds_v WHERE parent_id = ${seedId}`,
  )
  return rows[0]?.n
}

const tension = async (firstDate: string, secondDate: string) => {
  const source = await archive.make('sources', { title: `source ${tag}`, type: 'book' })
  const self = await claim('self voice')
  const book = await claim('book voice')
  await mention(self, firstDate)
  await mention(book, secondDate, { voiceType: 'source', source: source.id })
  const connection = await edge(self, 'tension', book)
  return { self, book, source: source.id, connection }
}

describe('score_creative_seeds', () => {
  it('files a tension seed with the exact score, links and placeholder question', async () => {
    const { self, book, source, connection } = await tension('2020-01-01', '2020-12-31')

    const { data } = await score()

    const seed = await seedOf(self)
    expect(data.createdSeedIds).toContain(seed?.id)
    expect(seed).toMatchObject({
      seedType: 'tension',
      status: 'incubating',
      score: 4.085,
      lastActivityAt: '2020-12-31T00:00:00.000Z',
      workingQuestion: `self voice ${tag}`,
      claims: [self, book],
      connections: [connection],
      sources: [source],
    })
  })

  it('leaves the seed and its version history alone on a second run', async () => {
    const { self } = await tension('2020-01-01', '2020-12-31')
    await score()
    const seed = await seedOf(self)
    const versionsBefore = await versions(seed?.id ?? 0)

    const { data } = await score()

    expect(data.refreshedSeedIds).not.toContain(seed?.id)
    expect(data.unchanged).toBeGreaterThanOrEqual(1)
    expect(await seedOf(self)).toEqual(seed)
    expect(await versions(seed?.id ?? 0)).toBe(versionsBefore)
  })

  it('refreshes only score, activity and links of a seed a person has curated', async () => {
    const [one, two, three] = [await claim('one'), await claim('two'), await claim('three')]
    await mention(one, '2020-01-01')
    await mention(two, '2020-02-01')
    await mention(three, '2020-03-01')
    await edge(one, 'supports', two)
    await edge(two, 'supports', three)
    await score()
    const seed = await seedOf(one, 'convergence')
    const riff = await archive.entry('riff entry')
    await archive.payload.update({
      collection: 'creative-seeds',
      id: seed?.id ?? 0,
      data: {
        workingQuestion: `curated ${tag}`,
        structuralQuestions: [{ question: 'Why?' }],
        medium: 'essay',
        riffs: [riff.id],
      },
      overrideAccess: true,
    })
    const curated = await seedOf(one, 'convergence')
    const four = await claim('four')
    await mention(four, '2021-06-01')
    await edge(three, 'supports', four)

    await score()

    const after = await seedOf(one, 'convergence')
    expect(after?.claims).toEqual([one, two, three, four])
    expect(after?.lastActivityAt).toBe('2021-06-01T00:00:00.000Z')
    expect(after?.score).toBeGreaterThan(curated?.score ?? 0)
    for (const field of [
      'workingQuestion',
      'structuralQuestions',
      'medium',
      'riffs',
      'status',
    ] as const) {
      expect(after?.[field]).toEqual(curated?.[field])
    }
  })

  it('never touches ready or trashed seeds and files no duplicate', async () => {
    const ready = await tension('2020-01-01', '2020-06-01')
    const trashed = await tension('2020-01-01', '2020-06-01')
    await score()
    const readySeed = await seedOf(ready.self, 'tension')
    const trashedSeed = await seedOf(trashed.self, 'tension')
    await archive.payload.update({
      collection: 'creative-seeds',
      id: readySeed?.id ?? 0,
      data: { status: 'ready' },
      overrideAccess: true,
    })
    await archive.payload.db.drizzle.execute(
      sql`UPDATE creative_seeds SET deleted_at = now() WHERE id = ${trashedSeed?.id ?? 0}`,
    )
    const readyBefore = await seedOf(ready.self, 'tension')
    const trashedBefore = await seedOf(trashed.self, 'tension')
    await mention(ready.self, '2022-01-01')
    await mention(trashed.self, '2022-01-01')

    const { data } = await score()

    expect(data.skippedCurated).toBeGreaterThanOrEqual(2)
    expect(await seedOf(ready.self, 'tension')).toEqual(readyBefore)
    expect(await seedOf(trashed.self, 'tension')).toEqual(trashedBefore)
    for (const { self } of [ready, trashed]) {
      const tensions = (await seedsOf(self)).filter(({ seedType }) => seedType === 'tension')
      expect(tensions).toHaveLength(1)
    }
  })

  it('files a recurrence seed from 90 days and none below', async () => {
    const long = await claim('long gap')
    const short = await claim('short gap')
    await mention(long, '2020-01-01')
    await mention(long, '2020-04-30')
    await mention(short, '2020-01-01')
    await mention(short, '2020-03-01')

    await score()

    expect((await seedOf(long))?.seedType).toBe('recurrence')
    expect(await seedsOf(short)).toEqual([])
  })

  it('files a convergence seed from three entries and none from two', async () => {
    const three = [await claim('c1'), await claim('c2'), await claim('c3')]
    const two = [await claim('d1'), await claim('d2')]
    for (const [index, id] of [...three, ...two].entries()) {
      await mention(id, `2020-0${index + 1}-01`)
    }
    await edge(three[0] ?? 0, 'supports', three[1] ?? 0)
    await edge(three[1] ?? 0, 'answers', three[2] ?? 0)
    await edge(two[0] ?? 0, 'supports', two[1] ?? 0)

    await score()

    expect((await seedOf(three[0] ?? 0))?.seedType).toBe('convergence')
    expect(await seedsOf(two[0] ?? 0)).toEqual([])
  })

  it('files an arc seed from an evolves-from chain across two entries', async () => {
    const early = await claim('early view')
    const late = await claim('late view')
    await mention(early, '2020-01-01')
    await mention(late, '2021-01-01')
    await edge(late, 'evolves-from', early)

    await score()

    expect((await seedOf(early, 'arc'))?.claims).toEqual([early, late])
  })

  it('ignores other people’s voices when scoring', async () => {
    const person = await archive.make('people', { name: `person ${tag}` })
    const { self, book } = await tension('2020-01-01', '2020-12-31')
    await score()
    const before = await seedOf(self)

    for (const id of [self, book]) {
      await mention(id, '2024-01-01', { voiceType: 'external-person', person: person.id })
    }
    await archive.make('life-events', {
      title: `event ${tag}`,
      people: [person.id],
      occurredAt: '2025-01-01',
    })
    const { data } = await score()

    expect(data.refreshedSeedIds).not.toContain(before?.id)
    expect(await seedOf(self)).toEqual(before)
  })

  it('files nothing for a dismissed tension edge', async () => {
    const a = await claim('dismissed a')
    const b = await claim('dismissed b')
    await mention(a, '2020-01-01')
    await mention(b, '2020-12-31')
    await edge(a, 'tension', b, 'dismissed')

    await score()

    expect(await seedsOf(a)).toEqual([])
  })

  it('returns seeds best score first with at most three evidence excerpts per seed', async () => {
    const top = await archive.make('creative-seeds', {
      workingQuestion: `top ${tag}`,
      seedType: 'arc',
      score: 1_000_000,
    })
    const { self, book } = await tension('2020-01-01', '2020-12-31')
    for (const date of ['2020-02-01', '2020-03-01', '2020-04-01']) await mention(self, date)
    const latest = await mention(book, '2021-01-01')
    const latestExcerpt = `excerpt ${book} 2021-01-01 ${tag}`

    const { data } = await score(20)

    expect(data.seeds[0]?.id).toBe(top.id)
    const scores = data.seeds.map((seed) => seed.score ?? -Infinity)
    expect(scores).toEqual(scores.toSorted((x, y) => y - x))
    for (let index = 1; index < data.seeds.length; index++) {
      const [prev, next] = [data.seeds[index - 1], data.seeds[index]]
      if (prev?.score !== next?.score) continue
      expect(Date.parse(prev?.lastActivityAt ?? '')).toBeGreaterThanOrEqual(
        Date.parse(next?.lastActivityAt ?? ''),
      )
    }
    const mine = data.seeds.find((seed) => seed.claimIds.includes(self))
    expect(mine?.evidence.length).toBeLessThanOrEqual(3)
    expect(mine?.evidence.map((item) => item.verbatimExcerpt)).toContain(latestExcerpt)

    const stored = await archive.payload.findByID({
      collection: 'mentions',
      id: latest.id,
      depth: 0,
      overrideAccess: true,
    })
    await archive.trash(Number(stored.entry))
    const after = (await score(20)).data.seeds.find((seed) => seed.claimIds.includes(self))
    expect(after?.evidence.map((item) => item.verbatimExcerpt)).not.toContain(latestExcerpt)
  })

  it('survives a claim being deleted while it runs', async () => {
    const { self, book } = await tension('2020-01-01', '2020-12-31')

    const [scored] = await Promise.all([
      score(),
      archive.payload.delete({ collection: 'claims', id: self, overrideAccess: true }),
    ])

    expect(scored.isError).toBe(false)
    expect(await archive.count('claims', { id: { equals: self } })).toBe(0)
    expect(await archive.count('claims', { id: { equals: book } })).toBe(1)
  })
})

describe('propose_seed_questions', () => {
  const makeSeed = (extra: Record<string, unknown> = {}) =>
    archive.make('creative-seeds', {
      workingQuestion: `seed ${tag}`,
      seedType: 'tension',
      ...extra,
    })
  const propose = (seedId: number, questions: unknown) =>
    archive.callTool<{ error?: string; status?: string; structuralQuestions?: string[] }>(
      'propose_seed_questions',
      { seedId, questions },
    )
  const read = (id: number) =>
    archive.payload.findByID({
      collection: 'creative-seeds',
      id,
      depth: 0,
      overrideAccess: true,
    })

  it('writes the questions and nothing else', async () => {
    const { id } = await makeSeed()
    const before = await read(id)

    const { data } = await propose(id, ['Why did it end?', 'ما الذي تغير؟'])

    expect(data.structuralQuestions).toEqual(['Why did it end?', 'ما الذي تغير؟'])
    const after = await read(id)
    expect(after.structuralQuestions?.map(({ question }) => question)).toEqual(
      data.structuralQuestions,
    )
    const untouched = { structuralQuestions: undefined, updatedAt: undefined, updatedBy: undefined }
    expect({ ...after, ...untouched }).toEqual({ ...before, ...untouched })
  })

  it.each([
    ['a newline', ['Two\nlines?']],
    ['more than 200 characters', [`${'x'.repeat(200)}?`]],
    ['no question mark', ['Not a question']],
    ['duplicates', ['Same?', 'same?']],
    ['four questions', ['a?', 'b?', 'c?', 'd?']],
  ])('rejects %s', async (_name, questions) => {
    const { id } = await makeSeed()
    const result = await propose(id, questions)
    expect(result.isError).toBe(true)
    expect(result.text).toMatch(/^Input validation error/)
  })

  it('refuses a missing or trashed seed, a curated seed and one with questions', async () => {
    const trashed = await makeSeed()
    await archive.payload.db.drizzle.execute(
      sql`UPDATE creative_seeds SET deleted_at = now() WHERE id = ${trashed.id}`,
    )
    const ready = await makeSeed({ status: 'ready' })
    const asked = await makeSeed({ structuralQuestions: [{ question: 'Already?' }] })

    expect((await propose(trashed.id, ['Q?'])).data).toEqual({ error: 'seed-not-found' })
    expect((await propose(2_147_483_647, ['Q?'])).data).toEqual({ error: 'seed-not-found' })
    expect((await propose(ready.id, ['Q?'])).data).toEqual({
      error: 'seed-not-incubating',
      status: 'ready',
    })
    expect((await propose(asked.id, ['Q?'])).data).toEqual({
      error: 'seed-already-has-questions',
    })
  })
})
