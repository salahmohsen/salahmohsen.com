import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'

import type { ClaimRef, ExtractionPlan, Original } from '../../model/extraction-plan'
import { claimEmbeddingModel } from '../../model/claim-embedding'
import { inOrder, txRows, vectorParam } from './db'
import {
  digest,
  provenance,
  engineVersion,
  connectionIdentity,
  symmetricConnection,
  claimIdentity,
  mentionIdentity,
} from './engine'
import { inScope } from './claim-candidates'
import { ArchiveToolError } from './tool-response'

export type EntryRow = Original & {
  id: number
  body_text: string | null
  default_occurred_at: string | null
  deleted_at: string | null
  processing_content_fingerprint: string | null
  processing_last_extracted_fingerprint: string | null
}

type Write = {
  entry: Pick<EntryRow, 'id' | 'default_occurred_at'>
  plan: ExtractionPlan
  vectors: readonly (readonly number[])[]
  model: string
  fingerprint: string
}

type Resolve = (ref: ClaimRef) => number

const own = (req: PayloadRequest) => ({ overrideAccess: true, req, depth: 0 }) as const

const createClaims = (req: PayloadRequest, { plan, vectors, model, fingerprint, entry }: Write) =>
  inOrder(
    plan.claims.map((claim, index) => async () => {
      const engine = provenance(
        model,
        fingerprint,
        claimIdentity(entry.id, claim.kind, claim.statement),
      )
      const {
        rows: [existing],
      } = await txRows<{ id: number; statement: string }>(
        req,
        sql`
        SELECT id,statement FROM claims WHERE engine_idempotency_key=${engine.idempotencyKey} FOR SHARE`,
      )
      if (existing) {
        if (existing.statement !== claim.statement) throw new ArchiveToolError('claim-edited')
        return { tempKey: claim.tempKey, id: existing.id, reused: true }
      }
      const { id } = await req.payload.create({
        collection: 'claims',
        data: {
          engine,
          kind: claim.kind,
          language: claim.language,
          statement: claim.statement,
          searchIndex: { englishPivot: claim.englishPivot, embeddingModel: claimEmbeddingModel },
        },
        ...own(req),
      })
      const vector = vectors[index]
      if (!vector) throw new Error('Missing embedding for a new claim')
      const { rowCount } = await txRows(
        req,
        sql`UPDATE "claims" SET "embedding" = ${vectorParam(vector)}::vector WHERE "id" = ${id}`,
      )
      if (rowCount !== 1) throw new Error('Claim embedding was not stored')
      return { tempKey: claim.tempKey, id }
    }),
  )

const creationTimestamps = () => {
  const createdAt = new Date().toISOString()
  return { createdAt, updatedAt: createdAt }
}

const createMentions = (
  req: PayloadRequest,
  { entry, plan, model, fingerprint }: Write,
  resolve: Resolve,
) =>
  inOrder(
    plan.mentions.map((mention) => async () => {
      const { id } = await req.payload.create({
        collection: 'mentions',
        data: {
          ...creationTimestamps(),
          engine: provenance(
            model,
            fingerprint,
            mentionIdentity(entry.id, fingerprint, resolve(mention.claim), mention.verbatimExcerpt),
          ),
          verbatimExcerpt: mention.verbatimExcerpt,
          entry: entry.id,
          claim: resolve(mention.claim),
          voiceType: mention.voiceType,
          stance: mention.stance,
          source: mention.sourceId,
          person: mention.personId,
          speakerLabel: mention.speakerLabel,
          language: mention.language,
          occurredAt: mention.occurredAt ?? entry.default_occurred_at ?? undefined,
        },
        ...own(req),
      })
      return id
    }),
  )

const checkConnection = async (
  req: PayloadRequest,
  entryId: number,
  { source, target, type }: { source: number; target: number; type: string },
) => {
  const symmetric = symmetricConnection(type)
  const {
    rows: [existing],
  } = await txRows(
    req,
    sql`SELECT id FROM connections WHERE type=${type}
    AND ((source_claim_id=${source} AND target_claim_id=${target}) OR
      (${symmetric} AND target_claim_id=${source} AND source_claim_id=${target})) FOR SHARE`,
  )
  if (existing) throw new ArchiveToolError('connection-already-reviewed-or-proposed')
  const { rows } = await txRows(
    req,
    sql`
    WITH evidence AS (
      SELECT m.claim_id,m.entry_id,m.voice_type,m.verbatim_excerpt,m.source_id,e.date_precision,
        coalesce(m.occurred_at,e.occurred_at,e.written_at) AS event_date
      FROM mentions m JOIN entries e ON e.id=m.entry_id
      WHERE m.claim_id IN (${source},${target}) AND ${inScope({})} AND e.kind <> 'dream'
        AND strpos(e.body_text,m.verbatim_excerpt)>0
        AND m.stance IS DISTINCT FROM 'hunch'
    )
    SELECT 1 FROM evidence a CROSS JOIN evidence b
    WHERE a.claim_id=${source} AND b.claim_id=${target} AND ${entryId} IN (a.entry_id,b.entry_id)
      AND a.verbatim_excerpt<>b.verbatim_excerpt
      AND (${type !== 'recurs'} OR (a.entry_id<>b.entry_id AND (a.source_id IS NULL OR a.source_id IS DISTINCT FROM b.source_id)))
      AND (${type !== 'evolves-from'} OR (a.voice_type='self' AND b.voice_type='self' AND a.entry_id<>b.entry_id
        AND a.date_precision='exact' AND b.date_precision='exact' AND a.event_date>b.event_date))
    LIMIT 1`,
  )
  if (!rows.length)
    throw new ArchiveToolError('validation-failed', {
      reason: 'missing-independent-or-ordered-evidence',
    })
  return connectionIdentity(type, source, target)
}

const createConnections = (
  req: PayloadRequest,
  { plan, model, fingerprint, entry }: Write,
  resolve: Resolve,
) =>
  inOrder(
    plan.connections.map((connection) => async () => {
      const source = resolve(connection.source)
      const target = resolve(connection.target)
      const identity = await checkConnection(req, entry.id, {
        source,
        target,
        type: connection.type,
      })
      const { id } = await req.payload.create({
        collection: 'connections',
        data: {
          ...creationTimestamps(),
          sourceClaim: source,
          targetClaim: target,
          engine: provenance(model, fingerprint, identity),
          qualification: connection.qualification,
          type: connection.type,
          rationale: connection.rationale,
          origin: connection.origin,
          status: 'proposed',
        },
        ...own(req),
      })
      return id
    }),
  )

const createLifeEvents = (req: PayloadRequest, { entry, plan }: Write) =>
  inOrder(
    plan.lifeEvents.map((event) => async () => {
      const importRef =
        'extraction:' + digest([entry.id, event.dateProvenance?.anchorPhrase, event.title])
      const {
        docs: [existing],
      } = await req.payload.find({
        collection: 'life-events',
        where: { importRef: { equals: importRef } },
        limit: 1,
        ...own(req),
      })
      if (existing) return existing.id
      const { id } = await req.payload.create({
        collection: 'life-events',
        data: {
          importRef,
          title: event.title,
          occurredAt: event.occurredAt,
          datePrecision: event.datePrecision,
          dateProvenance: event.dateProvenance,
          people: event.peopleIds,
          sourceEntries: [entry.id],
          status: 'proposed',
        },
        ...own(req),
      })
      return id
    }),
  )

/** Creates the planned claims, embeddings, mentions, connections and life events, then marks the entry fingerprint extracted, all on the open transaction. */
export const writeExtraction = async (req: PayloadRequest, write: Write) => {
  const { entry, fingerprint } = write
  const claimIds = new Map<string, number>()
  const resolve: Resolve = (ref) => {
    const id = 'tempKey' in ref ? claimIds.get(ref.tempKey) : ref.claimId
    if (id === undefined) throw new Error('A planned claim reference did not resolve')
    return id
  }
  const [claims, mentions, connections, lifeEvents, marked] = await inOrder([
    async () => {
      const made = await createClaims(req, write)
      for (const { tempKey, id } of made) claimIds.set(tempKey, id)
      return made
    },
    () => createMentions(req, write, resolve),
    () => createConnections(req, write, resolve),
    () => createLifeEvents(req, write),
    () =>
      txRows(
        req,
        sql`UPDATE "entries" SET "processing_last_extracted_fingerprint" = ${fingerprint},
          processing_extraction_version=${engineVersion}, processing_last_extracted_at=clock_timestamp()
          WHERE "id" = ${entry.id} AND "deleted_at" IS NULL AND "processing_content_fingerprint" = ${fingerprint}`,
      ),
  ])
  if (marked.rowCount !== 1) throw new ArchiveToolError('fingerprint-mismatch')
  return {
    claims: claims.filter((claim) => !('reused' in claim)),
    mentions,
    connections,
    lifeEvents,
  }
}
