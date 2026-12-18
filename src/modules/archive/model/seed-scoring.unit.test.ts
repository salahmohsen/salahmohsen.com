import { describe, expect, it } from 'vitest'

import { detectSeedCandidates, type GraphEdge, type GraphMention } from './seed-scoring'

const day = 86_400_000
const start = Date.UTC(2020, 0, 1)

const at = (days: number) => start + days * day

const mention = (
  claimId: number,
  entryId: number,
  days: number,
  extra: Partial<GraphMention> = {},
) =>
  ({
    id: entryId,
    excerpt: `passage ${claimId} ${entryId}`,
    stance: null,
    claimId,
    entryId,
    voiceType: 'self',
    sourceId: null,
    effectiveAt: at(days),
    ...extra,
  }) satisfies GraphMention

const edge = (
  id: number,
  type: GraphEdge['type'],
  [sourceClaimId, targetClaimId]: [number, number],
  status: string | null = 'proposed',
) => ({ id, type, status, sourceClaimId, targetClaimId }) satisfies GraphEdge

describe('detectSeedCandidates', () => {
  it('scores a tension edge across two entries with the documented formula', () => {
    const [candidate] = detectSeedCandidates({
      edges: [edge(1, 'tension', [1, 2])],
      mentions: [mention(1, 10, 0), mention(2, 11, 365, { voiceType: 'source', sourceId: 5 })],
    })
    expect(candidate).toEqual({
      seedType: 'tension',
      score: 4.085,
      lastActivityAt: at(365),
      claimIds: [1, 2],
      connectionIds: [1],
      sourceIds: [5],
      supportingMentions: [10, 11],
      counterevidenceMentions: [],
      anchorClaimId: 1,
    })
  })

  it('drops dismissed edges and edges to claims without live mentions', () => {
    const mentions = [mention(1, 10, 0), mention(2, 11, 5)]
    expect(
      detectSeedCandidates({ edges: [edge(1, 'tension', [1, 2], 'dismissed')], mentions }),
    ).toEqual([])
    expect(detectSeedCandidates({ edges: [edge(1, 'tension', [1, 99])], mentions })).toEqual([])
  })

  it.each([
    [89, 0],
    [90, 1],
  ])('finds a recurs component only from 90 days: %i days gives %i', (days, count) => {
    const found = detectSeedCandidates({
      edges: [edge(1, 'recurs', [1, 2])],
      mentions: [mention(1, 10, 0), mention(2, 11, days)],
    })
    expect(found.filter(({ seedType }) => seedType === 'recurrence')).toHaveLength(count)
  })

  it('finds a single claim recurring across two entries 90 days apart', () => {
    const [candidate] = detectSeedCandidates({
      edges: [],
      mentions: [mention(1, 10, 0), mention(1, 11, 90), mention(2, 12, 0)],
    })
    expect(candidate).toMatchObject({ seedType: 'recurrence', claimIds: [1], connectionIds: [] })
  })

  it.each([
    [2, 0],
    [3, 1],
  ])('finds convergence only from three entries: %i entries gives %i', (entries, count) => {
    const claimIds = Array.from({ length: entries }, (_, index) => index + 1)
    const found = detectSeedCandidates({
      edges: claimIds.slice(1).map((id) => edge(id, id % 2 ? 'supports' : 'answers', [1, id])),
      mentions: claimIds.map((id) => mention(id, 10 + id, id)),
    })
    expect(found.filter(({ seedType }) => seedType === 'convergence')).toHaveLength(count)
  })

  it.each([
    [1, 0],
    [2, 1],
  ])('finds an arc only from two entries: %i entries gives %i', (entries, count) => {
    const found = detectSeedCandidates({
      edges: [edge(1, 'evolves-from', [2, 1])],
      mentions: [mention(1, 10, 0), mention(2, 10 + entries - 1, 5)],
    })
    expect(found.filter(({ seedType }) => seedType === 'arc')).toHaveLength(count)
  })

  it('rejects reversed chronology, duplicated passages, single-work repetition and guesses', () => {
    const first = mention(1, 10, 0)
    const later = mention(2, 11, 120)
    expect(
      detectSeedCandidates({ edges: [edge(1, 'evolves-from', [1, 2])], mentions: [first, later] }),
    ).toEqual([])
    const edges = [edge(1, 'recurs', [1, 2])]
    for (const change of [{ excerpt: first.excerpt }, { stance: 'reject' }, { stance: 'hunch' }]) {
      expect(detectSeedCandidates({ edges, mentions: [first, { ...later, ...change }] })).toEqual(
        [],
      )
    }
    expect(
      detectSeedCandidates({
        edges,
        mentions: [first, later].map((m) => ({ ...m, voiceType: 'source', sourceId: 3 })),
      }),
    ).toEqual([])
  })

  it('orders by score, then type, then lowest claim id', () => {
    const found = detectSeedCandidates({
      edges: [edge(1, 'tension', [3, 4]), edge(2, 'tension', [1, 2])],
      mentions: [mention(1, 10, 0), mention(2, 10, 0), mention(3, 11, 0), mention(4, 11, 0)],
    })
    expect(found.map(({ claimIds }) => claimIds)).toEqual([
      [1, 2],
      [3, 4],
    ])
  })

  it('adds a confirmed-edge bonus capped at four', () => {
    const base = { mentions: [mention(1, 10, 0), mention(2, 11, 0)] }
    const [plain] = detectSeedCandidates({ ...base, edges: [edge(1, 'tension', [1, 2])] })
    const [confirmed] = detectSeedCandidates({
      ...base,
      edges: [edge(1, 'tension', [1, 2], 'confirmed')],
    })
    expect((confirmed?.score ?? 0) - (plain?.score ?? 0)).toBeCloseTo(0.25, 3)
  })
})
