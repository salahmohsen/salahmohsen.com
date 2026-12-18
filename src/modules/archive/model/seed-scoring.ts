import type { connectionTypes, seedTypes } from './archive-options'

type SeedType = (typeof seedTypes)[number]

export type GraphEdge = {
  id: number
  type: (typeof connectionTypes)[number]
  status: string | null
  sourceClaimId: number
  targetClaimId: number
}

export type GraphMention = {
  id: number
  excerpt: string
  stance: string | null
  claimId: number
  entryId: number
  voiceType: 'self' | 'source'
  sourceId: number | null
  effectiveAt: number
}

type SeedGraph = { edges: GraphEdge[]; mentions: GraphMention[] }

export type SeedCandidate = {
  seedType: SeedType
  score: number
  lastActivityAt: number
  claimIds: number[]
  connectionIds: number[]
  sourceIds: number[]
  supportingMentions: number[]
  counterevidenceMentions: number[]
  anchorClaimId: number
}

type Cluster = {
  seedType: SeedType
  claimIds: number[]
  edges: GraphEdge[]
  minEntries: number
  minSpanDays: number
}

const dayMs = 86_400_000
const typeWeight: Record<SeedType, number> = {
  tension: 1,
  arc: 1,
  recurrence: 0.75,
  convergence: 0.5,
}

const round3 = (value: number) => Math.round(value * 1000) / 1000

const ascending = (numbers: Iterable<number>) => [...numbers].toSorted((a, b) => a - b)

const components = (edges: readonly GraphEdge[]) => {
  const parent = new Map<number, number>()
  const find = (id: number) => {
    let root = id
    while ((parent.get(root) ?? root) !== root) root = parent.get(root) ?? root
    return root
  }
  for (const { sourceClaimId, targetClaimId } of edges) {
    parent.set(find(sourceClaimId), find(targetClaimId))
  }
  const groups = new Map<number, { claimIds: Set<number>; edges: GraphEdge[] }>()
  for (const edge of edges) {
    const root = find(edge.sourceClaimId)
    const group = groups.get(root) ?? { claimIds: new Set<number>(), edges: [] }
    group.claimIds.add(edge.sourceClaimId).add(edge.targetClaimId)
    group.edges.push(edge)
    groups.set(root, group)
  }
  return [...groups.values()].map(({ claimIds, edges: own }) => ({
    claimIds: ascending(claimIds),
    edges: own,
  }))
}

const componentsOf = (edges: GraphEdge[], types: GraphEdge['type'][]) => {
  const wanted = new Set(types)
  return components(edges.filter(({ type }) => wanted.has(type)))
}

const clustersOf = (
  seedType: SeedType,
  found: Array<Pick<Cluster, 'claimIds' | 'edges'>>,
  thresholds: Pick<Cluster, 'minEntries' | 'minSpanDays'>,
) => found.map((cluster) => ({ seedType, ...cluster, ...thresholds }) satisfies Cluster)

const detectClusters = (edges: GraphEdge[], claimIds: number[]) => {
  const recurring = componentsOf(edges, ['recurs'])
  const recurringClaims = new Set(recurring.flatMap(({ claimIds: own }) => own))
  const loners = claimIds
    .filter((id) => !recurringClaims.has(id))
    .map((id) => ({ claimIds: [id], edges: [] }))
  const thresholds = (minEntries: number, minSpanDays = 0) => ({ minEntries, minSpanDays })
  return [
    ...clustersOf(
      'tension',
      edges
        .filter(({ type }) => type === 'tension')
        .map((edge) => ({
          claimIds: ascending([edge.sourceClaimId, edge.targetClaimId]),
          edges: [edge],
        })),
      thresholds(0),
    ),
    ...clustersOf('arc', componentsOf(edges, ['evolves-from']), thresholds(2)),
    ...clustersOf('recurrence', [...recurring, ...loners], thresholds(2, 90)),
    ...clustersOf('convergence', componentsOf(edges, ['supports', 'answers']), thresholds(3)),
  ]
}

const independent = (mentions: GraphMention[]) => {
  const passages = new Set<string>()
  const sources = new Set<number>()
  return mentions
    .toSorted((a, b) => a.effectiveAt - b.effectiveAt || a.id - b.id)
    .filter((m) => {
      const text = m.excerpt.normalize('NFC').trim().replace(/\s+/gu, ' ')
      if (passages.has(text)) return false
      if (m.voiceType === 'source') {
        if (m.sourceId === null || sources.has(m.sourceId)) return false
        sources.add(m.sourceId)
      }
      passages.add(text)
      return true
    })
}

const candidateOf = (
  cluster: Cluster,
  mentionsByClaim: ReadonlyMap<number, GraphMention[]>,
  exceptions: GraphMention[],
) => {
  const claims = new Set(cluster.claimIds)
  const mentions = independent(cluster.claimIds.flatMap((id) => mentionsByClaim.get(id) ?? []))
  if (new Set(mentions.map((m) => m.claimId)).size !== cluster.claimIds.length) return undefined
  const entries = new Set(mentions.map(({ entryId }) => entryId))
  const dates = mentions.map(({ effectiveAt }) => effectiveAt)
  const first = Math.min(...dates)
  const last = Math.max(...dates)
  const spanDays = dates.length < 2 ? 0 : (last - first) / dayMs
  if (entries.size < cluster.minEntries || spanDays < cluster.minSpanDays) return undefined
  const sourceIds = ascending(
    new Set(
      mentions.flatMap(({ sourceId, voiceType }) =>
        voiceType === 'source' && sourceId !== null ? [sourceId] : [],
      ),
    ),
  )
  const hasSelf = mentions.some(({ voiceType }) => voiceType === 'self')
  const confirmed = cluster.edges.filter(({ status }) => status === 'confirmed').length
  const anchor = cluster.claimIds
    .map((id) => ({
      id,
      entries: new Set(mentions.filter((m) => m.claimId === id).map((m) => m.entryId)).size,
    }))
    .toSorted((a, b) => b.entries - a.entries || a.id - b.id)[0]
  if (!anchor) return undefined
  return {
    seedType: cluster.seedType,
    score: round3(
      typeWeight[cluster.seedType] +
        Math.log2(1 + entries.size) +
        (0.5 * Math.min(spanDays, 1095)) / 365 +
        (hasSelf && sourceIds.length >= 1 ? 1 : 0) +
        0.25 * Math.min(confirmed, 4),
    ),
    lastActivityAt: last,
    claimIds: cluster.claimIds,
    connectionIds: ascending(cluster.edges.map(({ id }) => id)),
    sourceIds,
    supportingMentions: ascending(mentions.map((m) => m.id)),
    counterevidenceMentions: ascending(
      exceptions.filter((m) => claims.has(m.claimId)).map((m) => m.id),
    ),
    anchorClaimId: anchor.id,
  } satisfies SeedCandidate
}

/** Seed candidates in the graph of self and source mentions, best first; `external-person` voices and dismissed edges never count. */
export const detectSeedCandidates = ({ edges, mentions }: SeedGraph) => {
  const mentionsByClaim = new Map<number, GraphMention[]>()
  const exceptions = mentions.filter((m) => m.stance === 'reject')
  for (const mention of mentions) {
    if (mention.stance === 'reject' || mention.stance === 'hunch') continue
    const group = mentionsByClaim.get(mention.claimId) ?? []
    group.push(mention)
    mentionsByClaim.set(mention.claimId, group)
  }
  const live = edges.filter(({ status, sourceClaimId, targetClaimId, type }) => {
    const source = mentionsByClaim.get(sourceClaimId)
    const target = mentionsByClaim.get(targetClaimId)
    if (status === 'dismissed' || !source || !target) return false
    if (type !== 'evolves-from') return true
    return source.some(
      (later) =>
        later.voiceType === 'self' &&
        target.some(
          (earlier) =>
            earlier.voiceType === 'self' &&
            earlier.entryId !== later.entryId &&
            earlier.effectiveAt < later.effectiveAt,
        ),
    )
  })
  return detectClusters(live, ascending(mentionsByClaim.keys()))
    .flatMap((cluster) => candidateOf(cluster, mentionsByClaim, exceptions) ?? [])
    .toSorted(
      (a, b) =>
        b.score - a.score ||
        a.seedType.localeCompare(b.seedType) ||
        (a.claimIds[0] ?? 0) - (b.claimIds[0] ?? 0),
    )
}
