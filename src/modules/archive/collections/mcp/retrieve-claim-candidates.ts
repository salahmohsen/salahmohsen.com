import { z } from 'zod'

import {
  claimRows,
  groupByClaim,
  liveMentions,
  searchLanes,
  type LaneName,
  type LaneResults,
  type MentionRow,
} from '../knowledge/claim-candidates'
import { entryIds } from './evidence'
import type { Embedder } from '../providers/voyage'
import { archiveTool } from './tool-response'

const text = z.string().trim().min(1).max(2000)

const input = z.strictObject({
  queryText: text.describe('What the new entry says, in the entry’s own language.'),
  englishPivot: text.optional().describe('The same idea in English, for the lexical lane.'),
  arabicQuery: text
    .optional()
    .describe(
      'Arabic stems for the lexical lane. Matching is by substring of the normalized word (diacritics, hamza, alef-maqsura, ta marbuta and digits folded), so pass the stem: طرد finds اتطردت and الطرد.',
    ),
  oppositeQueryText: text.optional().describe('The opposite stance, for the polarity lane.'),
  entryIds: entryIds.optional(),
  excludeEntryId: z.number().int().positive().optional(),
  limitPerLane: z.number().int().min(1).max(15).default(6),
})

type LaneScore = { rank: number; distance: number; similarity: number }

const mentionOf = (row: MentionRow) => ({
  id: row.id,
  verbatimExcerpt: row.verbatim_excerpt,
  occurredAt: row.occurred_at,
  voiceType: row.voice_type,
  stance: row.stance,
  speakerLabel: row.speaker_label,
  entryId: row.entry_id,
  source:
    row.source_id === null
      ? null
      : { id: row.source_id, title: row.source_title, type: row.source_type },
  person:
    row.person_id === null
      ? null
      : { id: row.person_id, name: row.person_name, roleLabel: row.person_role_label },
})

const vectorScores = (hits: LaneResults['semantic']) =>
  new Map<number, LaneScore>(
    hits.map(({ id, distance }, index) => [
      id,
      { rank: index + 1, distance, similarity: 1 - distance },
    ]),
  )

const laneOrder: LaneName[] = ['semantic', 'polarity', 'lexical', 'sources']

const rankedClaims = (lanes: LaneResults) => {
  const scores = {
    semantic: vectorScores(lanes.semantic),
    polarity: vectorScores(lanes.polarity),
    sources: vectorScores(lanes.sources),
    lexical: new Map(
      lanes.lexical.map(({ id, score }, index) => [id, { rank: index + 1, score }] as const),
    ),
  }
  const ids = [...new Set(laneOrder.flatMap((name) => [...scores[name].keys()]))]
  return { scores, ids }
}

export const retrieveClaimCandidates = (embed: Embedder) =>
  archiveTool(
    {
      description:
        'Only with permission to send query text to Voyage. Supply entryIds for limited scope. Finds archive claims related to a new entry, in four independent lanes: semantic (query embedding), polarity (embedding of the opposite stance), lexical (stem-based Arabic and English substring matching on normalized text) and sources (source-voiced claims by the query embedding). Claims that appear only on trashed entries never show. Shared claims with out-of-scope evidence omit statement and pivot. Returns each lane in its own order with its own scores and a few live mentions per claim; nothing is fused or ranked across lanes.',
      input,
      annotations: { title: 'Retrieve claim candidates', readOnlyHint: true },
    },
    async (args, req) => {
      const texts = [args.queryText, ...(args.oppositeQueryText ? [args.oppositeQueryText] : [])]
      const [queryVector, oppositeVector] = await embed(texts, 'query')
      if (!queryVector) throw new Error('Embedding returned no query vector')
      const lanes = await searchLanes(req, {
        queryText: args.queryText,
        englishPivot: args.englishPivot,
        arabicQuery: args.arabicQuery,
        queryVector,
        oppositeVector,
        entryIds: args.entryIds,
        excludeEntryId: args.excludeEntryId,
        limit: args.limitPerLane,
      })
      const { scores, ids } = rankedClaims(lanes)
      const [claims, mentions] = await Promise.all([
        claimRows(req, ids, args),
        liveMentions(req, ids, args),
      ])
      const mentionsByClaim = groupByClaim(mentions)
      const results = claims.map((claim) => {
        const matchedLanes = laneOrder.filter((name) => scores[name].has(claim.id))
        const laneScores = Object.fromEntries(
          matchedLanes.map((name) => [name, scores[name].get(claim.id)]),
        )
        const own = mentionsByClaim.get(claim.id) ?? []
        return {
          id: claim.id,
          kind: claim.kind,
          statement: claim.statement,
          language: claim.language,
          englishPivot: claim.english_pivot,
          matchedLanes,
          laneScores,
          bestRank: Math.min(
            ...matchedLanes.map((name) => scores[name].get(claim.id)?.rank ?? Infinity),
          ),
          mentionCount: own.length,
          mentions: own.slice(0, 5).map(mentionOf),
        }
      })
      return {
        lanes: {
          semantic: lanes.semantic.map(({ id }) => id),
          polarity: lanes.polarity.map(({ id }) => id),
          lexical: lanes.lexical.map(({ id }) => id),
          sources: lanes.sources.map(({ id }) => id),
        },
        claims: results
          .toSorted(
            (a, b) =>
              a.bestRank - b.bestRank ||
              b.matchedLanes.length - a.matchedLanes.length ||
              a.id - b.id,
          )
          .map(({ bestRank: _rank, ...claim }) => claim),
      }
    },
  )
