import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'

import {
  validGrounds,
  reconcileSeeds,
  type ExistingSeed,
  type SeedPlan,
} from '../../model/seed-reconcile'
import { detectSeedCandidates } from '../../model/seed-scoring'
import { liveMentions } from './claim-candidates'
import { inOrder, inTransaction, txRows } from './db'
import { loadGraph, type Scope } from './seed-graph'
import { digest, provenance } from './engine'
import { archiveTool } from './tool-response'

const seedScoringLockKey = 4715263118

const input = z.strictObject({ limit: z.number().int().min(1).max(20).default(5) })

const idsOf = (values: ReadonlyArray<number | { id: number }> | null | undefined) =>
  (values ?? []).map((value) => (typeof value === 'object' ? value.id : value))

const instant = (ms: number) => new Date(ms).toISOString()

type Links = Pick<
  ExistingSeed,
  'claimIds' | 'connectionIds' | 'sourceIds' | 'supportingMentions' | 'counterevidenceMentions'
>

const fingerprint = (links: Links) =>
  digest([
    links.claimIds,
    links.connectionIds,
    links.sourceIds,
    links.supportingMentions,
    links.counterevidenceMentions,
  ])

const loadExistingSeeds = async (req: PayloadRequest) => {
  const { docs } = await req.payload.find({
    collection: 'creative-seeds',
    trash: true,
    pagination: false,
    depth: 0,
    overrideAccess: true,
    req,
  })
  return docs.map((doc) => {
    const links = {
      claimIds: idsOf(doc.claims),
      connectionIds: idsOf(doc.connections),
      sourceIds: idsOf(doc.sources),
      supportingMentions: idsOf(doc.supportingMentions),
      counterevidenceMentions: idsOf(doc.counterevidenceMentions),
    }
    return {
      ...links,
      id: doc.id,
      seedType: doc.seedType,
      status:
        doc.engine?.inputFingerprint === fingerprint(links) ? (doc.status ?? 'unknown') : 'curated',
      key: doc.engine?.idempotencyKey,
      trashed: Boolean(doc.deletedAt),
      score: doc.score ?? null,
      lastActivityAt: doc.lastActivityAt ? Date.parse(doc.lastActivityAt) : null,
    }
  }) satisfies (ExistingSeed & { key?: string | null })[]
}

const seedFields = (seed: SeedPlan['updates'][number] | SeedPlan['creates'][number]) => ({
  score: seed.score,
  lastActivityAt: instant(seed.lastActivityAt),
  claims: seed.claimIds,
  connections: seed.connectionIds,
  sources: seed.sourceIds,
  supportingMentions: seed.supportingMentions,
  counterevidenceMentions: seed.counterevidenceMentions,
})

const applyPlan = async (
  req: PayloadRequest,
  plan: SeedPlan,
  existing: Awaited<ReturnType<typeof loadExistingSeeds>>,
) => {
  const own = { collection: 'creative-seeds', overrideAccess: true, req, depth: 0 } as const
  const keys = new Set(existing.map((s) => s.key))
  const createdSeedIds = await inOrder(
    plan.creates.flatMap((seed) => {
      const engine = provenance('deterministic', fingerprint(seed), [seed.seedType, seed.claimIds])
      if (keys.has(engine.idempotencyKey)) return []
      return [
        async () => {
          const { id } = await req.payload.create({
            ...own,
            data: {
              ...seedFields(seed),
              engine,
              status: 'incubating',
              seedType: seed.seedType,
              workingQuestion: seed.workingQuestion,
            },
          })
          return id
        },
      ]
    }),
  )
  await inOrder(
    plan.updates.map(
      (update) => () =>
        req.payload.update({
          ...own,
          id: update.id,
          data: {
            ...seedFields(update),
            engine: { inputFingerprint: fingerprint(update), generatedAt: instant(Date.now()) },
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
  mentionIds: readonly number[],
  mentions: ReadonlyMap<number, Awaited<ReturnType<typeof liveMentions>>[number]>,
) =>
  mentionIds
    .flatMap((id) => mentions.get(id) ?? [])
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

const scoreGraph = async (req: PayloadRequest, scope?: Scope) => {
  await txRows(req, sql`SELECT id FROM creative_seeds FOR NO KEY UPDATE`)
  const [graph, existing] = await inOrder([
    () => loadGraph(req, scope),
    () => loadExistingSeeds(req),
  ])
  const fresh = scope && new Set(scope.mentions)
  const plan = reconcileSeeds(
    detectSeedCandidates(graph).filter(
      (candidate) => !fresh || candidate.supportingMentions.some((id) => fresh.has(id)),
    ),
    scope ? existing.map((seed) => ({ ...seed, status: 'curated' })) : existing,
    (claimId) => graph.statements.get(claimId) ?? '',
    scope ? undefined : graph.mentions,
  )
  return { ...(await applyPlan(req, plan, existing)), plan }
}

/** Acquire before locking graph rows. Use the returned scorer on this transaction only. */
export const lockSeedScoring = async (req: PayloadRequest) => {
  await txRows(req, sql`SELECT pg_advisory_xact_lock(${seedScoringLockKey}::bigint)`)
  return (scope?: Scope) => scoreGraph(req, scope)
}

export const scoreCreativeSeeds = archiveTool(
  {
    description:
      'Writes across the full archive only on explicit invitation. Detects convergence, tension, arc and recurrence seeds in the claim graph and files them as incubating creative seeds. Scoring is deterministic and uses only self and source voices; people contribute nothing. Existing incubating seeds only get a refreshed score, last activity and extra links; curated, non-incubating and trashed seeds are never changed. Returns the top incubating seeds with their latest live evidence. New seeds carry the anchor claim’s statement as a placeholder working question, which `propose_seed_questions` and a human can improve.',
    input,
    annotations: { title: 'Score creative seeds', idempotentHint: true, destructiveHint: false },
  },
  async ({ limit }, req) => {
    const run = await inTransaction(req, async () => {
      const score = await lockSeedScoring(req)
      return { ...(await score()), seeds: await topSeeds(req, limit) }
    })
    const mentions = await liveMentions(
      req,
      run.seeds.flatMap((seed) => idsOf(seed.claims)),
    )
    const byId = new Map(mentions.map((m) => [m.id, m]))
    return {
      createdSeedIds: run.createdSeedIds,
      refreshedSeedIds: run.refreshedSeedIds,
      unchanged: run.plan.unchanged,
      skippedCurated: run.plan.skippedCurated,
      seeds: run.seeds.map((seed) => {
        const grounds = validGrounds(
          {
            supportingMentions: idsOf(seed.supportingMentions),
            counterevidenceMentions: idsOf(seed.counterevidenceMentions),
          },
          byId,
        )
        return {
          id: seed.id,
          seedType: seed.seedType,
          score: seed.score ?? null,
          lastActivityAt: seed.lastActivityAt ?? null,
          workingQuestion: seed.workingQuestion,
          structuralQuestions: (seed.structuralQuestions ?? []).map(({ question }) => question),
          claimIds: idsOf(seed.claims),
          connectionIds: idsOf(seed.connections),
          sourceIds: idsOf(seed.sources),
          evidence: evidenceFor(grounds.supportingMentions, byId),
          counterevidence: evidenceFor(grounds.counterevidenceMentions, byId),
        }
      }),
    }
  },
)
