import { describe, expect, it, vi } from 'vitest'

import { archiveMcp } from '../archive-mcp.test-utils'
import { basis, voyageNetwork } from '../voyage.test-utils'

vi.hoisted(() => {
  process.env.VOYAGE_API_KEY = 'pa-test-key'
  delete process.env.VOYAGE_BASE_URL
})

type Lane = 'semantic' | 'polarity' | 'lexical' | 'sources'
type Retrieved = {
  lanes: Record<Lane, number[]>
  claims: Array<{
    id: number
    statement: string
    englishPivot: string | null
    matchedLanes: Lane[]
    laneScores: Partial<Record<Lane, { rank: number; distance?: number; score?: number }>>
    mentionCount: number
    mentions: Array<{ entryId: number; verbatimExcerpt: string }>
  }>
}

const voyage = voyageNetwork()
const archive = archiveMcp()
const { tag } = archive
const uniquePhrase = `unique-body-phrase-${tag}`

const near = (position: number, other: number, weight: number) => [
  ...basis(position).map((value, index) => (index === other ? weight : value)),
]

const seedClaim = async (
  statement: string,
  options: {
    entryId: number
    vector?: readonly number[]
    pivot?: string
    voice?: 'self' | 'source'
    extraEntries?: number[]
  },
) => {
  const claim = await archive.make('claims', {
    kind: 'claim',
    language: 'ar-eg',
    statement: `${statement} ${tag}`,
    searchIndex: { englishPivot: options.pivot },
  })
  const source =
    options.voice === 'source'
      ? await archive.make('sources', { title: `source ${tag}`, type: 'book' })
      : undefined
  for (const entry of [options.entryId, ...(options.extraEntries ?? [])]) {
    await archive.make('mentions', {
      verbatimExcerpt: `excerpt of ${statement}`,
      entry,
      claim: claim.id,
      voiceType: options.voice ?? 'self',
      source: source?.id,
    })
  }
  if (options.vector) await archive.setEmbedding(claim.id, options.vector)
  return claim.id
}

const retrieve = (args: Record<string, unknown>) =>
  archive.callTool<Retrieved>('retrieve_claim_candidates', {
    queryText: `query ${tag}`,
    arabicQuery: 'zzqx',
    ...args,
  })

const only = (ids: number[], mine: number[]) => ids.filter((id) => mine.includes(id))

describe('retrieve_claim_candidates', () => {
  it('orders the semantic lane by distance and hides null embeddings and trashed entries', async () => {
    const live = await archive.entry(`live ${uniquePhrase}`)
    const trashed = await archive.entry('trashed entry')
    const closest = await seedClaim('closest', { entryId: live.id, vector: basis(900) })
    const middle = await seedClaim('middle', { entryId: live.id, vector: near(900, 901, 1) })
    const farther = await seedClaim('farther', { entryId: live.id, vector: near(900, 901, 2) })
    const unembedded = await seedClaim('unembedded', { entryId: live.id })
    const hidden = await seedClaim('hidden', {
      entryId: trashed.id,
      vector: basis(900),
    })
    const mixed = await seedClaim('mixed', {
      entryId: live.id,
      extraEntries: [trashed.id],
      vector: near(900, 901, 3),
    })
    await archive.trash(trashed.id)
    voyage.vectors.set(`query ${tag}`, basis(900))
    const mine = [closest, middle, farther, unembedded, hidden, mixed]

    const { data, text } = await retrieve({})

    expect(only(data.lanes.semantic, mine)).toEqual([closest, middle, farther, mixed])
    const byId = new Map(data.claims.map((claim) => [claim.id, claim]))
    expect(byId.get(middle)?.laneScores.semantic?.distance).toBeCloseTo(1 - Math.SQRT1_2, 5)
    expect(byId.get(farther)?.laneScores.semantic?.distance).toBeCloseTo(1 - 1 / Math.sqrt(5), 5)
    expect(byId.has(hidden)).toBe(false)
    expect(byId.has(unembedded)).toBe(false)
    expect(byId.get(mixed)?.mentionCount).toBe(1)
    expect(byId.get(mixed)?.mentions).toHaveLength(1)
    expect(byId.get(mixed)?.mentions[0]?.entryId).toBe(live.id)
    expect(text).not.toContain(uniquePhrase)
    expect(text).not.toContain('bodyText')
  })

  it('leaves out the excluded entry and shows only the other mentions of a shared claim', async () => {
    const excluded = await archive.entry('excluded entry')
    const other = await archive.entry('other entry')
    const onlyExcluded = await seedClaim('only excluded', {
      entryId: excluded.id,
      vector: basis(920),
    })
    const shared = await seedClaim('shared', {
      entryId: excluded.id,
      extraEntries: [other.id],
      vector: basis(920),
    })
    voyage.vectors.set(`query ${tag}`, basis(920))

    const { data } = await retrieve({ excludeEntryId: excluded.id })

    const ids = data.claims.map(({ id }) => id)
    expect(ids).not.toContain(onlyExcluded)
    const claim = data.claims.find(({ id }) => id === shared)
    expect(claim?.mentions.map(({ entryId }) => entryId)).toEqual([other.id])
    expect(claim).toMatchObject({ statement: null, englishPivot: null })
    const scoped = await retrieve({
      entryIds: [other.id],
      oppositeQueryText: 'opposite',
      arabicQuery: 'only excluded shared',
    })
    expect(scoped.data.claims.map((row) => row.id)).toEqual([shared])
    for (const idsInLane of Object.values(scoped.data.lanes)) {
      expect(idsInLane).not.toContain(onlyExcluded)
    }
  })

  it('runs the polarity lane only with oppositeQueryText, in one query request', async () => {
    const live = await archive.entry('polarity entry')
    const agree = await seedClaim('agree', { entryId: live.id, vector: basis(930) })
    const disagree = await seedClaim('disagree', { entryId: live.id, vector: basis(931) })
    voyage.vectors.set(`query ${tag}`, basis(930))
    voyage.vectors.set(`opposite ${tag}`, basis(931))

    const without = await retrieve({})
    expect(without.data.lanes.polarity).toEqual([])
    voyage.requests = []
    const { data } = await retrieve({ oppositeQueryText: `opposite ${tag}` })

    expect(voyage.requests).toHaveLength(1)
    expect(voyage.requests[0]?.body).toMatchObject({
      input_type: 'query',
      input: [`query ${tag}`, `opposite ${tag}`],
    })
    expect(only(data.lanes.polarity, [agree, disagree])[0]).toBe(disagree)
    expect(only(data.lanes.semantic, [agree, disagree])[0]).toBe(agree)
  })

  describe('lexical lane', () => {
    const arabic = `إتطردت من الشغل`
    const entryText = 'lexical entry'
    const found = async (args: Record<string, unknown>, claimId: number) => {
      const { data } = await retrieve(args)
      return only(data.lanes.lexical, [claimId])
    }

    it('matches normalized stems as substrings and English pivots case-insensitively', async () => {
      const live = await archive.entry(entryText)
      const claim = await seedClaim(arabic, { entryId: live.id, pivot: 'I got fired from work' })

      expect(await found({ arabicQuery: 'اتْطرد' }, claim)).toEqual([claim])
      expect(await found({ arabicQuery: 'طَرد' }, claim)).toEqual([claim])
      expect(await found({ arabicQuery: 'أُطرد' }, claim)).toEqual([])
      expect(await found({ arabicQuery: 'zzqx', englishPivot: 'FIRED' }, claim)).toEqual([claim])
    })

    it('matches a ligature pivot stored folded against a plain query', async () => {
      const live = await archive.entry(entryText)
      const claim = await seedClaim(arabic, { entryId: live.id, pivot: 'o\uFB03ce move' })
      expect(await found({ arabicQuery: 'zzqx', englishPivot: 'office' }, claim)).toEqual([claim])
    })

    it('gives no lexical results for a query of punctuation only', async () => {
      const { data } = await retrieve({ arabicQuery: '%_ ؟' })
      expect(data.lanes.lexical).toEqual([])
    })
  })

  it('lists a claim found by two lanes once with both scores, keeping lanes independent', async () => {
    const live = await archive.entry('two lanes entry')
    const claim = await seedClaim('اتطردت من الشغل', { entryId: live.id, vector: basis(940) })
    voyage.vectors.set(`query ${tag}`, basis(940))

    const { data } = await retrieve({ arabicQuery: 'اتطرد' })

    expect(data.claims.filter(({ id }) => id === claim)).toHaveLength(1)
    const entry = data.claims.find(({ id }) => id === claim)
    expect(entry?.matchedLanes).toEqual(['semantic', 'lexical'])
    expect(entry?.laneScores.semantic?.rank).toBe(1)
    expect(entry?.laneScores.lexical?.score).toBe(1)
    expect(data.lanes.semantic).toContain(claim)
    expect(data.lanes.lexical).toContain(claim)
  })

  it('surfaces a source-voiced claim that the semantic lane ranks out', async () => {
    const live = await archive.entry('sources entry')
    const diary = await seedClaim('diary', { entryId: live.id, vector: basis(950) })
    const book = await seedClaim('book', {
      entryId: live.id,
      vector: near(950, 951, 3),
      voice: 'source',
    })
    voyage.vectors.set(`query ${tag}`, basis(950))

    const { data } = await retrieve({ limitPerLane: 1 })

    expect(data.lanes.semantic).toEqual([diary])
    expect(data.lanes.sources).toEqual([book])
    expect(data.claims.map(({ id }) => id)).toContain(book)
  })

  it('returns six claims per lane by default', async () => {
    const live = await archive.entry('limit entry')
    for (const index of [0, 1, 2, 3, 4, 5, 6, 7]) {
      await seedClaim(`bulk ${index}`, { entryId: live.id, vector: basis(960) })
    }
    voyage.vectors.set(`query ${tag}`, basis(960))

    const { data } = await retrieve({})
    expect(data.lanes.semantic).toHaveLength(6)

    const rejected = await retrieve({ limitPerLane: 16 })
    expect(rejected.isError).toBe(true)
    expect(rejected.text).toMatch(/^Input validation error/)
  })

  it('reports an embedding failure through the tool', async () => {
    voyage.statuses = [{ status: 401 }]
    const { isError, data } = await retrieve({})
    expect(isError).toBe(true)
    expect(data).toMatchObject({ error: 'embedding-failed', status: 401 })
  })
})
