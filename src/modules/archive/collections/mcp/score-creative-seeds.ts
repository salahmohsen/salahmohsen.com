import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'

import { reconcileSeeds, type ExistingSeed, type SeedPlan } from '../../model/seed-reconcile'
import { detectSeedCandidates, type GraphEdge, type GraphMention } from '../../model/seed-scoring'
import { groupByClaim, liveMentions } from './claim-candidates'
import { inOrder, inTransaction, isoUtc, txRows } from './db'
import { archiveTool } from './tool-response'

const seedScoringLockKey = 4715263118

const input = z.strictObject({ limit: z.number().int().min(1).max(20).default(5) })

const voicedMentions = sql`FROM mentions m JOIN entries e ON e.id = m.entry_id
  WHERE e.deleted_at IS NULL AND m.voice_type IN ('self', 'source')`

type EdgeRow = {
  id: number
  type: GraphEdge['type']
  status: string | null
  source_claim_id: number
  target_claim_id: number
}

type MentionRow = {
  claim_id: number
  entry_id: number
  voice_type: GraphMention['voiceType']
  source_id: number | null
  effective_at: string
}

const loadGraph = async (req: PayloadRequest) => {
  const [edges, mentions, claims, sources] = await inOrder([
    () =>
      txRows<EdgeRow>(
        req,
        sql`SELECT id, type, status, source_claim_id, target_claim_id FROM connections
          WHERE status IS DISTINCT FROM 'dismissed' FOR SHARE`,
      ),
    () =>
      txRows<MentionRow>(
        req,
        sql`SELECT m.claim_id, m.entry_id, m.voice_type, m.source_id,
          ${isoUtc(sql`coalesce(m.occurred_at, e.occurred_at, e.written_at, m.created_at)`)} AS effective_at
          ${voicedMentions}`,
      ),
    () =>
      txRows<{ id: number; statement: string }>(
        req,
        sql`SELECT id, statement FROM claims
          WHERE id IN (SELECT m.claim_id ${voicedMentions}) FOR SHARE`,
      ),
    () =>
      txRows<{ id: number }>(
        req,
        sql`SELECT id FROM sources
          WHERE id IN (SELECT m.source_id ${voicedMentions} AND m.source_id IS NOT NULL) FOR SHARE`,
      ),
  ])
  const liveClaims = new Set(claims.rows.map(({ id }) => id))
  const liveSources = new Set(sources.rows.map(({ id }) => id))
  return {
    statements: new Map(claims.rows.map(({ id, statement }) => [id, statement])),
    edges: edges.rows
      .filter((row) => liveClaims.has(row.source_claim_id) && liveClaims.has(row.target_claim_id))
      .map((row) => ({
        id: row.id,
        type: row.type,
        status: row.status,
        sourceClaimId: row.source_claim_id,
        targetClaimId: row.target_claim_id,
      })),
    mentions: mentions.rows
      .filter((row) => liveClaims.has(row.claim_id))
      .map((row) => ({
        claimId: row.claim_id,
        entryId: row.entry_id,
        voiceType: row.voice_type,
        sourceId: row.source_id !== null && liveSources.has(row.source_id) ? row.source_id : null,
        effectiveAt: Date.parse(row.effective_at),
      })),
  }
}

const idsOf = (values: ReadonlyArray<number | { id: number }> | null | undefined) =>
  (values ?? []).map((value) => (typeof value === 'object' ? value.id : value))

const instant = (ms: number) => new Date(ms).toISOString()

const loadExistingSeeds = async (req: PayloadRequest) => {
  const { docs } = await req.payload.find({
    collection: 'creative-seeds',
    trash: true,
    pagination: false,
    depth: 0,
    overrideAccess: true,
    req,
  })
  return docs.map((doc) => ({
    id: doc.id,
    seedType: doc.seedType,
    status: doc.status ?? 'unknown',
    trashed: Boolean(doc.deletedAt),
    score: doc.score ?? null,
    lastActivityAt: doc.lastActivityAt ? Date.parse(doc.lastActivityAt) : null,
    claimIds: idsOf(doc.claims),
    connectionIds: idsOf(doc.connections),
    sourceIds: idsOf(doc.sources),
  })) satisfies ExistingSeed[]
}

const applyPlan = async (req: PayloadRequest, plan: SeedPlan) => {
  const own = { collection: 'creative-seeds', overrideAccess: true, req, depth: 0 } as const
  const createdSeedIds = await inOrder(
    plan.creates.map((seed) => async () => {
      const { id } = await req.payload.create({
        ...own,
        data: {
          status: 'incubating',
          seedType: seed.seedType,
          score: seed.score,
          lastActivityAt: instant(seed.lastActivityAt),
          workingQuestion: seed.workingQuestion,
          claims: seed.claimIds,
          connections: seed.connectionIds,
          sources: seed.sourceIds,
        },
      })
      return id
    }),
  )
  await inOrder(
    plan.updates.map(
      (update) => () =>
        req.payload.update({
          ...own,
          id: update.id,
          data: {
            score: update.score,
            lastActivityAt: instant(update.lastActivityAt),
            claims: update.claimIds,
            connections: update.connectionIds,
            sources: update.sourceIds,
          },
        }),
    ),
  )
  return { createdSeedIds, refreshedSeedIds: plan.updates.map(({ id }) => id) }
}

const topSeeds = async (req: PayloadRequest, limit: number) => {
  const { rows } = await txRows<{ id: number }>(
    req,
    sql`SELECT id FROM creative_seeds WHERE deleted_at IS NULL AND status = 'incubating'
      ORDER BY score DESC NULLS LAST, last_activity_at DESC NULLS LAST, id LIMIT ${limit}`,
  )
  if (rows.length === 0) return []
  const order = rows.map(({ id }) => id)
  const { docs } = await req.payload.find({
    collection: 'creative-seeds',
    where: { id: { in: order } },
    pagination: false,
    depth: 0,
    req,
  })
  return docs.toSorted((a, b) => order.indexOf(a.id) - order.indexOf(b.id))
}

const evidenceFor = (
  claimIds: readonly number[],
  mentionsByClaim: ReadonlyMap<number, Awaited<ReturnType<typeof liveMentions>>>,
) =>
  claimIds
    .flatMap((claimId) => mentionsByClaim.get(claimId) ?? [])
    .toSorted(
      (a, b) =>
        (b.occurred_at ? Date.parse(b.occurred_at) : -Infinity) -
          (a.occurred_at ? Date.parse(a.occurred_at) : -Infinity) || b.id - a.id,
    )
    .slice(0, 3)
    .map((row) => ({
      mentionId: row.id,
      claimId: row.claim_id,
      entryId: row.entry_id,
      verbatimExcerpt: row.verbatim_excerpt,
      occurredAt: row.occurred_at,
      voiceType: row.voice_type,
    }))

export const scoreCreativeSeeds = archiveTool(
  {
    description:
      'Detects convergence, tension, arc and recurrence seeds in the claim graph and files them as incubating creative seeds. Scoring is deterministic and uses only self and source voices; people contribute nothing. Existing incubating seeds only get a refreshed score, last activity and extra links; curated, non-incubating and trashed seeds are never changed. Returns the top incubating seeds with their latest live evidence. New seeds carry the anchor claim’s statement as a placeholder working question, which `propose_seed_questions` and a human can improve.',
    input,
    annotations: { title: 'Score creative seeds', idempotentHint: true, destructiveHint: false },
  },
  async ({ limit }, req) => {
    const run = await inTransaction(req, async () => {
      await txRows(req, sql`SELECT pg_advisory_xact_lock(${seedScoringLockKey}::bigint)`)
      await txRows(req, sql`SELECT id FROM creative_seeds FOR NO KEY UPDATE`)
      const graph = await loadGraph(req)
      const plan = reconcileSeeds(
        detectSeedCandidates(graph),
        await loadExistingSeeds(req),
        (claimId) => graph.statements.get(claimId) ?? '',
      )
      return { ...(await applyPlan(req, plan)), plan, seeds: await topSeeds(req, limit) }
    })
    const mentions = await liveMentions(
      req,
      run.seeds.flatMap((seed) => idsOf(seed.claims)),
    )
    const mentionsByClaim = groupByClaim(mentions)
    return {
      createdSeedIds: run.createdSeedIds,
      refreshedSeedIds: run.refreshedSeedIds,
      unchanged: run.plan.unchanged,
      skippedCurated: run.plan.skippedCurated,
      seeds: run.seeds.map((seed) => ({
        id: seed.id,
        seedType: seed.seedType,
        score: seed.score ?? null,
        lastActivityAt: seed.lastActivityAt ?? null,
        workingQuestion: seed.workingQuestion,
        structuralQuestions: (seed.structuralQuestions ?? []).map(({ question }) => question),
        claimIds: idsOf(seed.claims),
        connectionIds: idsOf(seed.connections),
        sourceIds: idsOf(seed.sources),
        evidence: evidenceFor(idsOf(seed.claims), mentionsByClaim),
      })),
    }
  },
)
