import { z } from 'zod'
import {
  claimKinds,
  connectionTypes,
  datePrecisions,
  languages,
  stances,
  voiceTypes,
} from './archive-options'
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
