import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'

import { reconcileSeeds, type ExistingSeed, type SeedPlan } from '../../model/seed-reconcile'
import { detectSeedCandidates } from '../../model/seed-scoring'
import { inOrder, txRows } from '../db'
import { loadGraph, type Scope } from './seed-graph'
import { digest, provenance } from './engine'

const seedScoringLockKey = 4715263118

export const idsOf = (values: ReadonlyArray<number | { id: number }> | null | undefined) =>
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
