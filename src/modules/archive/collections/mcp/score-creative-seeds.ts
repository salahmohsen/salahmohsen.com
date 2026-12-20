import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'

import { validGrounds } from '../../model/seed-reconcile'
import { idsOf, lockSeedScoring } from '../knowledge/scoring'
import { liveMentions } from '../knowledge/claim-candidates'
import { inTransaction, txRows } from '../db'
import { archiveTool } from './tool-response'

const input = z.strictObject({ limit: z.number().int().min(1).max(20).default(5) })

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
