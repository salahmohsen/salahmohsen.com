import type {
  claimKinds,
  connectionTypes,
  datePrecisions,
  languages,
  stances,
  voiceTypes,
} from './archive-options'
import { containsVerbatimExcerpt } from './entry-text'

export type ClaimRef = { claimId: number } | { tempKey: string }

export type ExtractionInput = {
  claimsToCreate: Array<{
    tempKey: string
    kind: (typeof claimKinds)[number]
    statement: string
    language: (typeof languages)[number]
    englishPivot: string
  }>
  mentionsToCreate: Array<{
    claim: ClaimRef
    verbatimExcerpt: string
    voiceType: (typeof voiceTypes)[number]
    stance?: (typeof stances)[number]
    sourceId?: number
    personId?: number
    speakerLabel?: string
    language?: (typeof languages)[number]
    occurredAt?: string
  }>
  connectionsToCreate: Array<{
    source: ClaimRef
    target: ClaimRef
    type: (typeof connectionTypes)[number]
    rationale?: string
  }>
  lifeEventsToPropose: Array<{
    title: string
    occurredAt?: string
    datePrecision: (typeof datePrecisions)[number]
    peopleIds: number[]
    dateProvenance?: { anchorPhrase?: string; computedFrom?: string }
  }>
}

type PlanProblemCode =
  | 'duplicate-temp-key'
  | 'unknown-temp-key'
  | 'self-loop'
  | 'claim-without-mention'
  | 'voice-mismatch'

type Mention = ExtractionInput['mentionsToCreate'][number]

export type ExtractionPlan = {
  claims: Array<ExtractionInput['claimsToCreate'][number] & { embeddingText: string }>
  mentions: Mention[]
  connections: Array<
    ExtractionInput['connectionsToCreate'][number] & { origin: 'intra-entry' | 'cross-entry' }
  >
  lifeEvents: ExtractionInput['lifeEventsToPropose']
  references: { claimIds: number[]; sourceIds: number[]; personIds: number[] }
}

const refKey = (ref: ClaimRef) => ('tempKey' in ref ? `t:${ref.tempKey}` : `c:${ref.claimId}`)

const sortedUnique = (ids: number[]) => [...new Set(ids)].toSorted((a, b) => a - b)

const selfVoiceProblem = ({ sourceId, personId, speakerLabel }: Mention) =>
  sourceId === undefined && personId === undefined && speakerLabel === undefined
    ? undefined
    : 'A self mention cannot have sourceId, personId or speakerLabel.'

const sourceVoiceProblem = ({ sourceId, personId }: Mention) =>
  sourceId !== undefined && personId === undefined
    ? undefined
    : 'A source mention needs sourceId and cannot have personId.'

const externalVoiceProblem = ({ sourceId, personId, speakerLabel }: Mention) =>
  (personId !== undefined || speakerLabel !== undefined) && sourceId === undefined
    ? undefined
    : 'An external-person mention needs personId or speakerLabel and cannot have sourceId.'

const voiceProblems = {
  self: selfVoiceProblem,
  source: sourceVoiceProblem,
  'external-person': externalVoiceProblem,
} satisfies Record<Mention['voiceType'], (mention: Mention) => string | undefined>

const voiceProblem = (mention: Mention) => voiceProblems[mention.voiceType](mention)

const problem = (code: PlanProblemCode, path: Array<string | number>, message: string) => ({
  path,
  code,
  message,
})

const refProblems = (ref: ClaimRef, path: Array<string | number>, tempKeys: ReadonlySet<string>) =>
  'tempKey' in ref && !tempKeys.has(ref.tempKey)
    ? [
        problem(
          'unknown-temp-key',
          [...path, 'tempKey'],
          `No claim in claimsToCreate has tempKey "${ref.tempKey}".`,
        ),
      ]
    : []

const claimProblems = (input: ExtractionInput, mentionRefs: ReadonlySet<string>) => {
  const seen = new Set<string>()
  return input.claimsToCreate.flatMap(({ tempKey }, index) => {
    const path = ['claimsToCreate', index, 'tempKey']
    const duplicate = seen.has(tempKey)
    seen.add(tempKey)
    if (duplicate) {
      return [problem('duplicate-temp-key', path, `tempKey "${tempKey}" is used twice.`)]
    }
    if (mentionRefs.has(`t:${tempKey}`)) return []
    return [
      problem(
        'claim-without-mention',
        path,
        `Claim "${tempKey}" needs at least one mention in this batch.`,
      ),
    ]
  })
}

const connectionProblems = (input: ExtractionInput, tempKeys: ReadonlySet<string>) =>
  input.connectionsToCreate.flatMap(({ source, target }, index) => {
    const base = ['connectionsToCreate', index]
    const selfLoop =
      refKey(source) === refKey(target)
        ? [problem('self-loop', [...base, 'target'], 'A connection cannot join a claim to itself.')]
        : []
    return [
      ...refProblems(source, [...base, 'source'], tempKeys),
      ...refProblems(target, [...base, 'target'], tempKeys),
      ...selfLoop,
    ]
  })

const mentionProblems = (input: ExtractionInput, tempKeys: ReadonlySet<string>) =>
  input.mentionsToCreate.flatMap((mention, index) => {
    const message = voiceProblem(mention)
    const voice = message
      ? [problem('voice-mismatch', ['mentionsToCreate', index, 'voiceType'], message)]
      : []
    return [...refProblems(mention.claim, ['mentionsToCreate', index, 'claim'], tempKeys), ...voice]
  })

const referencesOf = (input: ExtractionInput) => {
  const refs = [
    ...input.mentionsToCreate.map(({ claim }) => claim),
    ...input.connectionsToCreate.flatMap(({ source, target }) => [source, target]),
  ]
  const present = <T>(values: Array<T | undefined>) => values.filter((value) => value !== undefined)
  return {
    claimIds: sortedUnique(
      present(refs.map((ref) => ('claimId' in ref ? ref.claimId : undefined))),
    ),
    sourceIds: sortedUnique(present(input.mentionsToCreate.map(({ sourceId }) => sourceId))),
    personIds: sortedUnique([
      ...present(input.mentionsToCreate.map(({ personId }) => personId)),
      ...input.lifeEventsToPropose.flatMap(({ peopleIds }) => peopleIds),
    ]),
  } satisfies ExtractionPlan['references']
}

/** Validates an extraction batch against the entry text and derives what to write, collecting every problem instead of stopping at the first. */
export const planExtraction = (input: ExtractionInput, bodyText: string | null) => {
  const tempKeys = new Set(input.claimsToCreate.map(({ tempKey }) => tempKey))
  const mentionRefs = new Set(input.mentionsToCreate.map(({ claim }) => refKey(claim)))
  const invalidExcerpts = input.mentionsToCreate.flatMap(({ verbatimExcerpt }, index) =>
    containsVerbatimExcerpt(bodyText ?? '', verbatimExcerpt)
      ? []
      : [{ index, excerpt: verbatimExcerpt }],
  )
  return {
    invalidExcerpts,
    problems: [
      ...claimProblems(input, mentionRefs),
      ...mentionProblems(input, tempKeys),
      ...connectionProblems(input, tempKeys),
    ],
    plan: {
      claims: input.claimsToCreate.map((claim) => ({
        ...claim,
        embeddingText: `${claim.statement}\n${claim.englishPivot}`,
      })),
      mentions: input.mentionsToCreate,
      connections: input.connectionsToCreate.map((connection) => ({
        ...connection,
        origin:
          mentionRefs.has(refKey(connection.source)) && mentionRefs.has(refKey(connection.target))
            ? 'intra-entry'
            : 'cross-entry',
      })),
      lifeEvents: input.lifeEventsToPropose,
      references: referencesOf(input),
    } satisfies ExtractionPlan,
  }
}
