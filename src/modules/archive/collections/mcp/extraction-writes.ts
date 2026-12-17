import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'

import type { ClaimRef, ExtractionPlan } from '../../model/extraction-plan'
import { claimEmbeddingModel } from '../../model/claim-embedding'
import { inOrder, txRows, vectorParam } from './db'
import { ArchiveToolError } from './tool-response'

export type EntryRow = {
  id: number
  body_text: string | null
  default_occurred_at: string | null
  deleted_at: string | null
  processing_content_fingerprint: string | null
  processing_last_extracted_fingerprint: string | null
}

type Write = {
  entry: EntryRow
  plan: ExtractionPlan
  vectors: readonly (readonly number[])[]
  fingerprint: string
}

type Resolve = (ref: ClaimRef) => number

const own = (req: PayloadRequest) => ({ overrideAccess: true, req, depth: 0 }) as const

const createClaims = (req: PayloadRequest, { plan, vectors }: Write) =>
  inOrder(
    plan.claims.map((claim, index) => async () => {
      const { id } = await req.payload.create({
        collection: 'claims',
        data: {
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

const createMentions = (req: PayloadRequest, { entry, plan }: Write, resolve: Resolve) =>
  inOrder(
    plan.mentions.map((mention) => async () => {
      const { id } = await req.payload.create({
        collection: 'mentions',
        data: {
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

const createConnections = (req: PayloadRequest, { plan }: Write, resolve: Resolve) =>
  inOrder(
    plan.connections.map((connection) => async () => {
      const { id } = await req.payload.create({
        collection: 'connections',
        data: {
          sourceClaim: resolve(connection.source),
          targetClaim: resolve(connection.target),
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
      const { id } = await req.payload.create({
        collection: 'life-events',
        data: {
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
        sql`UPDATE "entries" SET "processing_last_extracted_fingerprint" = ${fingerprint}
          WHERE "id" = ${entry.id} AND "deleted_at" IS NULL AND "processing_content_fingerprint" = ${fingerprint}`,
      ),
  ])
  if (marked.rowCount !== 1) throw new ArchiveToolError('fingerprint-mismatch')
  return { claims, mentions, connections, lifeEvents }
}
