import { sql } from '@payloadcms/db-postgres'
import { z } from 'zod'

import { fullyInScope, inScope } from '../knowledge/claim-candidates'
import { isoUtc, readRows } from '../db'
import { archiveTool } from './tool-response'
import { ArchiveToolError } from '../error'

const id = z.number().int().positive()
export const entryIds = z.array(id).min(1).max(100)

export const readOriginalContext = archiveTool(
  {
    description:
      'Unrestricted operator only. Reads a live entry by ID without checking an invitation. Follow nextOffset to finish. No graph, private fields or generated interpretation.',
    input: z.strictObject({
      entryId: id,
      offset: z.number().int().min(0).max(2147479647).default(0),
      length: z.number().int().min(1).max(4000).default(1600),
    }),
    annotations: { title: 'Read original context', readOnlyHint: true },
  },
  async ({ entryId, offset, length }, req) => {
    const [entry] = await readRows(
      req,
      sql`
    SELECT id, kind, language, date_precision AS "datePrecision", ${isoUtc(sql`occurred_at`)} AS "occurredAt",
      processing_content_fingerprint AS "contentFingerprint",
      substr(body_text, ${offset + 1}::integer, ${length}::integer) AS passage,
      CASE WHEN char_length(body_text) > ${offset + length} THEN ${offset + length}::integer END AS "nextOffset"
    FROM entries WHERE id = ${entryId} AND deleted_at IS NULL`,
    )
    if (!entry) throw new ArchiveToolError('entry-not-found')
    return entry
  },
)

const focus = z.union([
  z.strictObject({ claimIds: z.array(id).min(1).max(8) }),
  z.strictObject({ connectionId: id }),
  z.strictObject({ seedId: id }),
])

const targets = (target: z.output<typeof focus>) => {
  if ('claimIds' in target) return sql`SELECT id FROM claims WHERE id IN ${target.claimIds}`
  if ('connectionId' in target)
    return sql`SELECT unnest(ARRAY[source_claim_id,target_claim_id]) AS id FROM connections
    WHERE id = ${target.connectionId} AND status IS DISTINCT FROM 'dismissed'`
  return sql`SELECT coalesce(r.claims_id,linked.claim_id) AS id FROM creative_seeds_rels r JOIN creative_seeds s ON s.id=r.parent_id
    LEFT JOIN mentions linked ON linked.id=r.mentions_id
    WHERE s.id=${target.seedId} AND s.deleted_at IS NULL AND s.status NOT IN ('dismissed','compost') AND r.path IN ('claims','supportingMentions','counterevidenceMentions')`
}

type Ground = { claimId: number; mentionId: number; counter: boolean }

export const exploreEvidence = archiveTool(
  {
    description:
      'Unrestricted operator only. Inspect evidence for a connection, seed or claims within caller-selected entryIds. No invitation check. Returns exact passages in context, attribution and exceptions. Excludes dismissed connections and stale or trashed evidence. No scoring or writes.',
    input: z.strictObject({ focus, entryIds, excludeEntryId: id.optional() }),
    annotations: { title: 'Explore evidence', readOnlyHint: true },
  },
  async (args, req) => {
    const seedId = 'seedId' in args.focus ? args.focus.seedId : null
    const connectionId = 'connectionId' in args.focus ? args.focus.connectionId : null
    const grounds = await readRows<Ground>(
      req,
      sql`WITH target AS (${targets(args.focus)}),
    evidence AS (
      SELECT m.id AS "mentionId", m.claim_id AS "claimId", m.entry_id AS "entryId", m.voice_type AS "voiceType",
        m.source_id AS "sourceId", m.person_id AS "personId", m.speaker_label AS "speakerLabel", m.stance, e.kind, e.date_precision AS "datePrecision",
        ${isoUtc(sql`coalesce(m.occurred_at,e.occurred_at,e.written_at)`)} AS "occurredAt",
        m.verbatim_excerpt AS "verbatimExcerpt",
        substring(e.body_text FROM greatest(1, pos-180) FOR least(pos-1,180)+length(m.verbatim_excerpt)+180) AS context,
        (m.stance IS NOT DISTINCT FROM 'reject' OR EXISTS (SELECT 1 FROM creative_seeds_rels r
          WHERE r.parent_id=${seedId} AND r.path='counterevidenceMentions' AND r.mentions_id=m.id)) AS counter
      FROM mentions m JOIN entries e ON e.id=m.entry_id
      CROSS JOIN LATERAL (SELECT strpos(e.body_text,m.verbatim_excerpt) AS pos) p
      WHERE m.claim_id IN (SELECT id FROM target) AND ${inScope(args)} AND pos>0 AND length(m.verbatim_excerpt) BETWEEN 1 AND 2000
    ), ranked AS (
      SELECT *, row_number() OVER (PARTITION BY "claimId",counter ORDER BY "occurredAt" DESC NULLS LAST, "mentionId") AS ordinal FROM evidence
    ) SELECT * FROM ranked WHERE ordinal<=3 ORDER BY ordinal,"claimId",counter DESC LIMIT 48`,
    )
    const ids = [...new Set(grounds.map((row) => row.claimId))]
    const complete = sql`${fullyInScope(args, sql`c.source_claim_id,c.target_claim_id`)} AND (c.engine_input_fingerprint IS NULL OR EXISTS (SELECT 1 FROM mentions m JOIN entries e ON e.id=m.entry_id WHERE m.claim_id IN (c.source_claim_id,c.target_claim_id) AND ${inScope(args)} AND e.processing_content_fingerprint=c.engine_input_fingerprint))`
    const connections =
      ids.length < 2
        ? []
        : await readRows(
            req,
            sql`
    SELECT id,type,status,source_claim_id AS "sourceClaimId",target_claim_id AS "targetClaimId",
      CASE WHEN ${complete} THEN rationale END AS rationale,
      CASE WHEN ${complete} THEN qualification END AS qualification
    FROM connections c WHERE source_claim_id IN ${ids} AND target_claim_id IN ${ids}
    AND status IS DISTINCT FROM 'dismissed' ${connectionId ? sql`AND id=${connectionId}` : sql``} ORDER BY id LIMIT 24`,
          )
    return {
      connections,
      sides: ids.map((claimId) => ({
        claimId,
        grounds: grounds.filter((row) => row.claimId === claimId && !row.counter),
        counterevidence: grounds.filter((row) => row.claimId === claimId && row.counter),
      })),
    }
  },
)
