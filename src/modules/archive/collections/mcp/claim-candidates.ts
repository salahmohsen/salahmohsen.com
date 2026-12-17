import { sql } from '@payloadcms/db-postgres'
import type { SQL } from '@payloadcms/db-postgres/drizzle'
import type { PayloadRequest } from 'payload'

import { normalizeArabicSearch, searchTokens } from '../../model/arabic-search'
import { isoUtc, readRows, vectorParam } from './db'

export type LaneName = 'semantic' | 'polarity' | 'lexical' | 'sources'

type VectorHit = { id: number; distance: number }
type LexicalHit = { id: number; score: number }

export type LaneResults = {
  semantic: VectorHit[]
  polarity: VectorHit[]
  sources: VectorHit[]
  lexical: LexicalHit[]
}

type SearchParams = {
  queryText: string
  englishPivot?: string
  arabicQuery?: string
  queryVector: readonly number[]
  oppositeVector?: readonly number[]
  excludeEntryId?: number
  limit: number
}

type ClaimRow = {
  id: number
  kind: string
  language: string
  statement: string
  english_pivot: string | null
}

export type MentionRow = {
  id: number
  claim_id: number
  entry_id: number
  verbatim_excerpt: string
  voice_type: string
  stance: string | null
  speaker_label: string | null
  occurred_at: string | null
  source_id: number | null
  source_title: string | null
  source_type: string | null
  person_id: number | null
  person_name: string | null
  person_role_label: string | null
}

const outside = (excludeEntryId?: number) =>
  excludeEntryId === undefined ? sql`TRUE` : sql`m.entry_id <> ${excludeEntryId}`

const eligible = (excludeEntryId?: number) => sql`
  SELECT DISTINCT m.claim_id FROM mentions m JOIN entries e ON e.id = m.entry_id
  WHERE e.deleted_at IS NULL AND ${outside(excludeEntryId)}`

const nearest = (
  req: PayloadRequest,
  vector: readonly number[],
  limit: number,
  scope: { excludeEntryId?: number; restriction?: SQL },
) =>
  readRows<VectorHit>(
    req,
    sql`SELECT c.id, (c.embedding <=> ${vectorParam(vector)}::vector) AS distance
      FROM claims c
      WHERE c.embedding IS NOT NULL AND c.id IN (${eligible(scope.excludeEntryId)}) ${scope.restriction ?? sql``}
      ORDER BY distance, c.id LIMIT ${limit}`,
  )

const sourceVoiced = (excludeEntryId?: number) => sql`AND c.id IN (
  SELECT m.claim_id FROM mentions m JOIN entries e ON e.id = m.entry_id
  WHERE e.deleted_at IS NULL AND m.voice_type = 'source' AND ${outside(excludeEntryId)})`

const lexicalLane = async (req: PayloadRequest, params: SearchParams) => {
  const { queryText, arabicQuery, englishPivot, excludeEntryId, limit } = params
  const tokens = searchTokens([arabicQuery ?? queryText, englishPivot ?? ''].join(' '))
  if (tokens.length === 0) return []
  const hits = tokens.map((token) => {
    const pattern = `%${token}%`
    return sql`(c.search_index_normalized_arabic ILIKE ${pattern} OR c.search_index_english_pivot ILIKE ${pattern})`
  })
  const score = sql.join(
    hits.map((hit) => sql`(CASE WHEN ${hit} THEN 1 ELSE 0 END)`),
    sql` + `,
  )
  const arabic = normalizeArabicSearch(arabicQuery ?? queryText)
  const english = normalizeArabicSearch(englishPivot ?? queryText)
  return readRows<LexicalHit>(
    req,
    sql`SELECT c.id, ((${score})::float8 / ${tokens.length}::float8) AS score
      FROM claims c
      WHERE c.id IN (${eligible(excludeEntryId)}) AND (${sql.join(hits, sql` OR `)})
      ORDER BY score DESC,
        greatest(
          word_similarity(${arabic}, coalesce(c.search_index_normalized_arabic, '')),
          word_similarity(${english}, coalesce(c.search_index_english_pivot, ''))
        ) DESC,
        c.id
      LIMIT ${limit}`,
  )
}

/** Runs the semantic, polarity, lexical and source lanes over claims that have a live mention outside `excludeEntryId`. */
export const searchLanes = async (req: PayloadRequest, params: SearchParams) => {
  const { queryVector, oppositeVector, excludeEntryId, limit } = params
  const [semantic, polarity, sources, lexical] = await Promise.all([
    nearest(req, queryVector, limit, { excludeEntryId }),
    oppositeVector ? nearest(req, oppositeVector, limit, { excludeEntryId }) : [],
    nearest(req, queryVector, limit, { excludeEntryId, restriction: sourceVoiced(excludeEntryId) }),
    lexicalLane(req, params),
  ])
  return { semantic, polarity, sources, lexical } satisfies LaneResults
}

/** Claim rows for `ids`, in no particular order. */
export const claimRows = async (req: PayloadRequest, ids: readonly number[]) =>
  ids.length === 0
    ? []
    : readRows<ClaimRow>(
        req,
        sql`SELECT id, kind, language, statement, search_index_english_pivot AS english_pivot
          FROM claims WHERE id IN ${ids}`,
      )

/** Groups mention rows by their claim id. */
export const groupByClaim = (rows: readonly MentionRow[]) => {
  const groups = new Map<number, MentionRow[]>()
  for (const row of rows) {
    const group = groups.get(row.claim_id) ?? []
    group.push(row)
    groups.set(row.claim_id, group)
  }
  return groups
}

/** Mentions of `claimIds` on live entries (outside `excludeEntryId`), oldest first, with their source and person. */
export const liveMentions = async (
  req: PayloadRequest,
  claimIds: readonly number[],
  excludeEntryId?: number,
) =>
  claimIds.length === 0
    ? []
    : readRows<MentionRow>(
        req,
        sql`SELECT m.id, m.claim_id, m.entry_id, m.verbatim_excerpt, m.voice_type, m.stance, m.speaker_label,
            ${isoUtc(sql`coalesce(m.occurred_at, e.occurred_at, e.written_at)`)} AS occurred_at,
            s.id AS source_id, s.title AS source_title, s.type AS source_type,
            p.id AS person_id, p.name AS person_name, p.role_label AS person_role_label
          FROM mentions m JOIN entries e ON e.id = m.entry_id AND e.deleted_at IS NULL
          LEFT JOIN sources s ON s.id = m.source_id LEFT JOIN people p ON p.id = m.person_id
          WHERE m.claim_id IN ${claimIds} AND ${outside(excludeEntryId)}
          ORDER BY m.claim_id, occurred_at ASC NULLS LAST, m.id`,
      )
