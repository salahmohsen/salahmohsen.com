import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'
import type { GraphEdge, GraphMention } from '../../model/seed-scoring'
import { inScope } from './claim-candidates'
import { inOrder, isoUtc, txRows } from '../db'

const voicedMentions = sql`FROM mentions m JOIN entries e ON e.id = m.entry_id
  WHERE ${inScope({})} AND m.voice_type IN ('self','source') AND e.kind<>'dream'
    AND strpos(e.body_text,m.verbatim_excerpt)>0 AND length(trim(m.verbatim_excerpt))>0
    AND coalesce(m.occurred_at,e.occurred_at,e.written_at) IS NOT NULL
    AND (m.voice_type='self' OR m.source_id IS NOT NULL)`

type EdgeRow = {
  id: number
  type: GraphEdge['type']
  status: string | null
  source_claim_id: number
  target_claim_id: number
}

type MentionRow = {
  id: number
  verbatim_excerpt: string
  stance: string | null
  claim_id: number
  entry_id: number
  voice_type: GraphMention['voiceType']
  source_id: number | null
  effective_at: string
}

export type Scope = { claims: number[]; mentions: number[]; connections: number[] }

export const loadGraph = async (req: PayloadRequest, scope?: Scope) => {
  const selected = scope ? sql` AND m.claim_id IN ${scope.claims} AND m.voice_type='self'` : sql``
  const relations = scope ? sql` AND id IN ${[0, ...scope.connections]}` : sql``
  const [mentions, edges, claims, sources] = await inOrder([
    () =>
      txRows<MentionRow>(
        req,
        sql`SELECT m.id,m.verbatim_excerpt,m.stance,m.claim_id, m.entry_id, m.voice_type, m.source_id,
          ${isoUtc(sql`coalesce(m.occurred_at, e.occurred_at, e.written_at)`)} AS effective_at
          ${voicedMentions} ${selected} ORDER BY m.id FOR SHARE OF m,e`,
      ),
    () =>
      txRows<EdgeRow>(
        req,
        sql`SELECT id, type, status, source_claim_id, target_claim_id FROM connections
          WHERE status IS DISTINCT FROM 'dismissed' ${relations} ORDER BY id FOR SHARE`,
      ),
    () =>
      txRows<{ id: number; statement: string }>(
        req,
        sql`SELECT id, statement FROM claims
          WHERE id IN (SELECT m.claim_id ${voicedMentions} ${selected}) FOR SHARE`,
      ),
    () =>
      txRows<{ id: number }>(
        req,
        sql`SELECT id FROM sources
          WHERE id IN (SELECT m.source_id ${voicedMentions} ${selected} AND m.source_id IS NOT NULL) FOR SHARE`,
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
        id: row.id,
        excerpt: row.verbatim_excerpt,
        stance: row.stance,
        claimId: row.claim_id,
        entryId: row.entry_id,
        voiceType: row.voice_type,
        sourceId: row.source_id !== null && liveSources.has(row.source_id) ? row.source_id : null,
        effectiveAt: Date.parse(row.effective_at),
      })),
  }
}
