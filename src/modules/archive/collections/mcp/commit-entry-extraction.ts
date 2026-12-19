import { sql } from '@payloadcms/db-postgres'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'

import {
  claimKinds,
  connectionTypes,
  datePrecisions,
  languages,
  stances,
  voiceTypes,
} from '../../model/archive-options'
import { planExtraction, type ExtractionPlan } from '../../model/extraction-plan'
import { shareSenderNames } from '../entry-links'
import { inTransaction, isoUtc, readRows, txRows } from './db'
import { writeExtraction, type EntryRow } from './extraction-writes'
import { engineVersion } from './engine'
import { archiveTool, ArchiveToolError } from './tool-response'
import type { Embedder } from './voyage'

const id = z.number().int().positive()
const tempKey = z.string().trim().min(1).max(64)
const claimRef = z.union([z.strictObject({ claimId: id }), z.strictObject({ tempKey })])
const line = (max: number) => z.string().trim().min(1).max(max)

export const extractionInput = z.strictObject({
  entryId: id,
  expectedContentFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  forceReextract: z
    .boolean()
    .optional()
    .describe('Deprecated. Repeating the current fingerprint never appends.'),
  model: line(100).default('unspecified'),
  claimsToCreate: z
    .array(
      z.strictObject({
        tempKey,
        kind: z.enum(claimKinds),
        statement: line(1000),
        language: z.enum(languages),
        englishPivot: line(1000),
      }),
    )
    .max(40)
    .default([]),
  mentionsToCreate: z
    .array(
      z.strictObject({
        claim: claimRef,
        verbatimExcerpt: z
          .string()
          .min(1)
          .max(2000)
          .describe(
            'Unique exact complete sentence or line with speaker, negation and qualifications intact.',
          ),
        voiceType: z.enum(voiceTypes),
        stance: z.enum(stances).optional(),
        sourceId: id.optional(),
        personId: id.optional(),
        speakerLabel: line(200).optional(),
        language: z.enum(languages).optional(),
        occurredAt: z.iso.date().optional(),
      }),
    )
    .max(80)
    .default([]),
  connectionsToCreate: z
    .array(
      z.strictObject({
        source: claimRef,
        target: claimRef,
        type: z.enum(connectionTypes),
        rationale: line(1000).describe(
          'Give the incompatible predictions under matching conditions, repeated mechanism, dated change, independent support or question answered.',
        ),
        qualification: line(1000).describe(
          'State the strongest exception, scope limit or remaining uncertainty after checking both sides.',
        ),
      }),
    )
    .max(60)
    .default([]),
  lifeEventsToPropose: z
    .array(
      z.strictObject({
        title: line(200),
        occurredAt: z.iso.date().optional(),
        datePrecision: z.enum(datePrecisions).default('exact'),
        peopleIds: z.array(id).max(20).default([]),
        dateProvenance: z
          .strictObject({ anchorPhrase: line(200).optional(), computedFrom: line(200).optional() })
          .optional(),
      }),
    )
    .max(20)
    .default([]),
})

type Input = z.output<typeof extractionInput>

const entryColumns = sql`id, kind, body_text, deleted_at,
  coalesce((SELECT jsonb_agg(jsonb_build_object('body',m.body,'direction',m.direction,'senderId',m.from_id))
    FROM entries_correspondence_messages m WHERE m._parent_id=entries.id), '[]'::jsonb) AS messages,
  ${isoUtc(sql`coalesce(occurred_at, written_at)`)} AS default_occurred_at,
  processing_content_fingerprint, processing_last_extracted_fingerprint`

const alreadyExtracted = (args: Input) => ({
  status: 'already-extracted',
  skipped: true,
  entryId: args.entryId,
  contentFingerprint: args.expectedContentFingerprint,
})

const gate = (entry: EntryRow | undefined, args: Input) => {
  if (!entry || entry.deleted_at !== null) throw new ArchiveToolError('entry-not-found')
  const current = entry.processing_content_fingerprint
  if (current !== args.expectedContentFingerprint) {
    throw new ArchiveToolError('fingerprint-mismatch', { currentFingerprint: current })
  }
  const done = entry.processing_last_extracted_fingerprint === args.expectedContentFingerprint
  return { entry, skip: done }
}

const referenceTables = { claims: 'claimIds', sources: 'sourceIds', people: 'personIds' } as const

const unknownReferences = async (req: PayloadRequest, references: ExtractionPlan['references']) => {
  const checks = await Promise.all(
    Object.entries(referenceTables).map(async ([table, key]) => {
      const wanted = references[key]
      if (wanted.length === 0) return []
      const found = await readRows<{ id: number }>(
        req,
        sql`SELECT id FROM ${sql.identifier(table)} WHERE id IN ${wanted}`,
      )
      const present = new Set(found.map((row) => row.id))
      return wanted
        .filter((value) => !present.has(value))
        .map((value) => ({ collection: table, id: value }))
    }),
  )
  return checks.flat()
}

export const commitEntryExtraction = (embed: Embedder) =>
  archiveTool(
    {
      description:
        'Operator only. With separate approval for writes and Voyage, commits one entry’s extraction in a single transaction: new claims (embedded as statement plus English pivot), mentions, connections and proposed life events. Excerpts must appear verbatim in the entry body text. Connection `origin` is derived server-side: `intra-entry` when both claims get a mention in this batch, otherwise `cross-entry`. Nothing is written when any check fails. An entry already extracted at this content fingerprint answers `already-extracted` even if forced. Review proposals from prompts/get archive_extraction and archive_evaluator first. Voyage may receive claims before the transaction. Each relation needs rationale and qualification. Events require an exact dateProvenance.anchorPhrase in a self mention.',
      input: extractionInput,
      annotations: { title: 'Commit entry extraction', destructiveHint: false },
    },
    async (args, req) => {
      const [row] = await readRows<EntryRow>(
        req,
        sql`SELECT ${entryColumns} FROM entries WHERE id = ${args.entryId}`,
      )
      const { entry, skip } = gate(row, args)
      if (skip) return alreadyExtracted(args)
      const { invalidExcerpts, problems, plan } = planExtraction(args, entry.body_text, entry)
      const missing = await unknownReferences(req, plan.references)
      if (invalidExcerpts.length > 0 || problems.length > 0) {
        throw new ArchiveToolError('invalid-batch', {
          invalidExcerpts,
          problems,
          unknownReferences: missing,
        })
      }
      if (missing.length > 0) {
        throw new ArchiveToolError('unknown-references', { unknownReferences: missing })
      }
      const vectors = await embed(
        plan.claims.map(({ embeddingText }) => embeddingText),
        'document',
      )
      return inTransaction(req, async () => {
        await shareSenderNames(req)
        const { rows } = await txRows<EntryRow>(
          req,
          sql`SELECT ${entryColumns} FROM entries WHERE id = ${args.entryId} FOR UPDATE`,
        )
        const locked = gate(rows[0], args)
        if (locked.skip) return alreadyExtracted(args)
        if (
          entry.kind === 'correspondence' &&
          planExtraction(args, locked.entry.body_text, locked.entry).problems.length
        ) {
          throw new ArchiveToolError('attribution-changed')
        }
        const created = await writeExtraction(req, {
          entry: locked.entry,
          plan,
          vectors,
          fingerprint: args.expectedContentFingerprint,
          model: args.model,
        })
        return {
          status: 'committed',
          extractionVersion: engineVersion,
          entryId: args.entryId,
          contentFingerprint: args.expectedContentFingerprint,
          created,
        }
      })
    },
  )
