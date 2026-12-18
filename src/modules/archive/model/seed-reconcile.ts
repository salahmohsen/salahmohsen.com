import type { SeedCandidate } from './seed-scoring'

export type ExistingSeed = {
  id: number
  seedType: SeedCandidate['seedType']
  status: string
  trashed: boolean
  score: number | null
  lastActivityAt: number | null
  claimIds: number[]
  connectionIds: number[]
  sourceIds: number[]
  supportingMentions: number[]
  counterevidenceMentions: number[]
}

type SeedFields = Pick<
  SeedCandidate,
  | 'seedType'
  | 'score'
  | 'lastActivityAt'
  | 'claimIds'
  | 'connectionIds'
  | 'sourceIds'
  | 'supportingMentions'
  | 'counterevidenceMentions'
>

type SeedCreate = SeedFields & { workingQuestion: string }

type SeedUpdate = Pick<
  SeedFields,
  | 'score'
  | 'lastActivityAt'
  | 'claimIds'
  | 'connectionIds'
  | 'sourceIds'
  | 'supportingMentions'
  | 'counterevidenceMentions'
> & { id: number }

export type SeedPlan = {
  creates: SeedCreate[]
  updates: SeedUpdate[]
  unchanged: number
  skippedCurated: number
}

type PoolEntry = { existing: ExistingSeed | undefined; next: SeedFields; question?: string }

const minimumJaccard = 0.5
const maxPlaceholderGraphemes = 200

const jaccard = (a: readonly number[], b: readonly number[]) => {
  const left = new Set(a)
  const shared = b.filter((id) => left.has(id))
  const union = new Set([...a, ...b]).size
  return union === 0 ? 0 : new Set(shared).size / union
}

const union = (a: readonly number[], b: readonly number[]) =>
  [...new Set([...a, ...b])].toSorted((x, y) => x - y)

const sameSet = (a: readonly number[], b: readonly number[]) => {
  const right = new Set(b)
  return a.length === b.length && a.every((id) => right.has(id))
}

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

/** The statement as a working question, cut to 200 graphemes with a trailing ellipsis. */
export const placeholderQuestion = (statement: string) => {
  const text = statement.trim()
  const graphemes = [...graphemeSegmenter.segment(text)]
  if (graphemes.length <= maxPlaceholderGraphemes) return text
  return `${graphemes
    .slice(0, maxPlaceholderGraphemes - 1)
    .map(({ segment }) => segment)
    .join('')}…`
}

const bestMatch = (pool: readonly PoolEntry[], candidate: SeedCandidate) =>
  pool
    .map((entry) => ({ entry, similarity: jaccard(entry.next.claimIds, candidate.claimIds) }))
    .filter(
      ({ entry, similarity }) =>
        entry.next.seedType === candidate.seedType && similarity >= minimumJaccard,
    )
    .toSorted(
      (a, b) =>
        b.similarity - a.similarity ||
        (a.entry.existing?.id ?? Infinity) - (b.entry.existing?.id ?? Infinity),
    )[0]?.entry

const isCurated = ({ existing }: PoolEntry) =>
  existing !== undefined && (existing.trashed || existing.status !== 'incubating')

const changedFrom = (existing: ExistingSeed, next: SeedFields) =>
  existing.score !== next.score ||
  existing.lastActivityAt !== next.lastActivityAt ||
  !sameSet(existing.claimIds, next.claimIds) ||
  !sameSet(existing.connectionIds, next.connectionIds) ||
  !sameSet(existing.sourceIds, next.sourceIds) ||
  !sameSet(existing.supportingMentions, next.supportingMentions) ||
  !sameSet(existing.counterevidenceMentions, next.counterevidenceMentions)

const fieldsOf = ({
  seedType,
  score,
  lastActivityAt,
  claimIds,
  connectionIds,
  sourceIds,
  supportingMentions,
  counterevidenceMentions,
}: SeedFields) =>
  ({
    seedType,
    score,
    lastActivityAt,
    claimIds,
    connectionIds,
    sourceIds,
    supportingMentions,
    counterevidenceMentions,
  }) satisfies SeedFields

const absorb = (entry: PoolEntry, candidate: SeedCandidate, replaceScore: boolean) => {
  const { next } = entry
  entry.next = {
    seedType: next.seedType,
    score: replaceScore ? candidate.score : Math.max(next.score, candidate.score),
    lastActivityAt: Math.max(next.lastActivityAt, candidate.lastActivityAt),
    claimIds: union(next.claimIds, candidate.claimIds),
    connectionIds: union(next.connectionIds, candidate.connectionIds),
    sourceIds: union(next.sourceIds, candidate.sourceIds),
    supportingMentions: replaceScore
      ? candidate.supportingMentions
      : union(next.supportingMentions, candidate.supportingMentions),
    counterevidenceMentions: replaceScore
      ? candidate.counterevidenceMentions
      : union(next.counterevidenceMentions, candidate.counterevidenceMentions),
  }
}

type Evidence = { id: number; stance: string | null }

export const validGrounds = (
  links: Pick<SeedFields, 'supportingMentions' | 'counterevidenceMentions'>,
  live: ReadonlyMap<number, Evidence>,
) => {
  const rejected = links.supportingMentions.filter((id) => live.get(id)?.stance === 'reject')
  const supportingMentions = links.supportingMentions.filter(
    (id) => live.has(id) && live.get(id)?.stance !== 'hunch' && live.get(id)?.stance !== 'reject',
  )
  const counterevidenceMentions = union(
    links.counterevidenceMentions.filter((id) => live.has(id)),
    rejected,
  )
  return { supportingMentions, counterevidenceMentions }
}

const refreshUnmatched = (
  pool: PoolEntry[],
  matched: Set<PoolEntry>,
  evidence: readonly Evidence[],
) => {
  const live = new Map(evidence.map((item) => [item.id, item]))
  for (const entry of pool) {
    if (!entry.existing || matched.has(entry) || isCurated(entry)) continue
    const next = { ...entry.next, ...validGrounds(entry.next, live) }
    if (
      sameSet(entry.next.supportingMentions, next.supportingMentions) &&
      sameSet(entry.next.counterevidenceMentions, next.counterevidenceMentions)
    )
      continue
    entry.next = { ...next, score: 0 }
    matched.add(entry)
  }
}

/** Matches candidates to existing seeds by type and claim overlap, refreshing only evidence on incubating seeds and leaving curated or trashed seeds alone. */
export const reconcileSeeds = (
  candidates: readonly SeedCandidate[],
  existing: readonly ExistingSeed[],
  statementOf: (claimId: number) => string,
  evidence?: readonly Evidence[],
) => {
  const pool: PoolEntry[] = existing.map((seed) => ({
    existing: seed,
    next: fieldsOf({ ...seed, score: seed.score ?? 0, lastActivityAt: seed.lastActivityAt ?? 0 }),
  }))
  const matched = new Set<PoolEntry>()
  let skippedCurated = 0
  for (const candidate of candidates) {
    const entry = bestMatch(pool, candidate)
    if (!entry) {
      const question = placeholderQuestion(statementOf(candidate.anchorClaimId))
      pool.push({ existing: undefined, next: fieldsOf(candidate), question })
    } else if (isCurated(entry)) {
      skippedCurated++
    } else {
      absorb(entry, candidate, entry.existing !== undefined && !matched.has(entry))
      if (entry.existing) matched.add(entry)
    }
  }
  if (evidence) refreshUnmatched(pool, matched, evidence)
  const refreshed = [...matched].flatMap((entry) =>
    entry.existing && changedFrom(entry.existing, entry.next)
      ? [
          {
            id: entry.existing.id,
            score: entry.next.score,
            lastActivityAt: entry.next.lastActivityAt,
            claimIds: entry.next.claimIds,
            connectionIds: entry.next.connectionIds,
            sourceIds: entry.next.sourceIds,
            supportingMentions: entry.next.supportingMentions,
            counterevidenceMentions: entry.next.counterevidenceMentions,
          },
        ]
      : [],
  )
  return {
    creates: pool.flatMap(({ existing: old, next, question }) =>
      old === undefined && question !== undefined ? [{ ...next, workingQuestion: question }] : [],
    ),
    updates: refreshed,
    unchanged: matched.size - refreshed.length,
    skippedCurated,
  } satisfies SeedPlan
}
