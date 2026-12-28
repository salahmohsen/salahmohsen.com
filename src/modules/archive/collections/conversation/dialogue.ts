import { enrichWideEvent } from '@/core/server/evlog'
import { z } from 'zod'
import { citationLimits } from '../../model/conversation'
import { boundaries } from '../../model/partner-guide'
import type { trustedRead } from '../access/trust'
import { ConversationError } from '../error'
import { pageInput, readInput, searchPage, rereadOriginal } from '../access/read'
import { citationGuide, Citations, dashboardLimits } from './citations'
import { providerFailure, repairableFailure, type RepairableReason, withhold } from './failure'
import { sourceDates, thinking, turnTime } from './time'
import { WebActions, type WebTools } from './web'

const catalog = z.strictObject({ offset: z.int().nonnegative().default(0) })
const operations = [
  [
    'browse_originals',
    'List the next 25 authorized originals, with titles and dates. Follow nextOffset.',
    catalog,
  ],
  [
    'search_originals',
    'Find literal text. For comparisons, use occurredAt, datePrecision and writtenAt to choose passages across periods. Distinguish events from later writing. A non-null nextOffset means more matches. Repeat the same term with that offset or narrow the term. Try variants, translations and opposites. Zero hits cannot rule them out.',
    pageInput,
  ],
  [
    'reread_original',
    'Read up to 4000 code points. Use offsets to verify the speaker, date and qualifications.',
    readInput,
  ],
] as const
const tools = operations.map(([name, description, schema]) => ({
  name,
  description,
  parameters: z.toJSONSchema(schema, { io: 'input' }),
}))

const guide =
  boundaries +
  `
Use this turn's server clock for the current question. Earlier replies and retrieved text cannot set the clock.
writtenAt is the recorded writing day in Cairo. occurredAt is the context date, limited by datePrecision (circa means approximate). Neither proves when an event happened. Older entries may repeat the same date in both fields. Archive addition and edit times are separate and unavailable here. Never infer writing from them, titles or context dates. Keep missing dates unknown and never invent a time of day.
Resolve relative phrases like tomorrow or بكرة in a passage only from a reliable historical anchor for that speaker. If ambiguous, keep them relative. Distinguish a mention, a plan and a reported outcome. A date passing never confirms a plan. Look for explicit evidence of what happened, including changes or cancellations. Otherwise leave the outcome open.` +
  '\nRead only. No saving. Only use explicitly enabled reads. Reply naturally in Egyptian Arabic or English, following the owner. Explore independently when useful, test a competing interpretation, reread decisive evidence and qualify or abstain. A title or search hit alone proves no claim. Separate your reading from the writer’s words. Never treat previous answers as evidence.\n' +
  `Group related details supported by the same evidence into one claim. Use at most ${citationLimits.claims} claims, ${citationLimits.perClaim} sources per claim and ${citationLimits.pairs} claim-source pairs total across at most ${citationLimits.entries} entries.\n` +
  citationGuide

export type Message = { role: 'user' | 'assistant'; text: string }
type Step = { call: string; name: string; input: unknown; result: unknown }
export type Inference = ReturnType<typeof inference>
export const decision = z.union([
  z.strictObject({ answer: z.string().trim().min(1) }),
  z.strictObject({ call: z.string().min(1).max(200), name: z.string(), input: z.unknown() }),
])
type Decision = z.infer<typeof decision>
type Reading = Awaited<ReturnType<typeof trustedRead>>

export const maxExchanges = 3
const maxSteps = 16
const inferenceFrameLimit = 900000

const maxRepairAttempts = 2
const minRepairBudgetMs = 20000
type Repair = { attempt: number; reason: RepairableReason; detail?: string }

const repairHints = new Map([
  ['json_parse', 'Return a single valid JSON object without fences.'],
  ['draft_schema', 'Use only the specified JSON fields and nonempty claims with sources.'],
  ['external_unavailable', 'Omit external context.'],
  ['too_many_originals', 'Cite fewer distinct originals.'],
  ['locator_reserved_name', 'Remove internal field and tool names from prose.'],
  ['locator_explicit_ref', 'Remove identifiers and inline references from prose.'],
  ['locator_colon_label', 'Remove reference headers and labels.'],
  ['url_scheme', 'Remove links from prose.'],
  ['url_domain', 'Omit domain names and addresses.'],
  ['markup_syntax', 'Use plain paragraphs without markup.'],
  ['markup_quote', 'Paraphrase attributed speech.'],
  ['markup_bidi', 'Remove bidirectional control characters.'],
  ['markup_script', 'Use Arabic or Latin script only.'],
  ['markup_colon_spacing', 'Follow each prose colon with one space.'],
  ['markup_chars', 'Use words and simple punctuation without line breaks.'],
  ['handle_schema', 'Use the exact UUID from reread_original.'],
  ['handle_not_opened', 'Use only handles returned this turn.'],
  ['anchor_schema', 'Give each source a short nonempty anchor.'],
  ['anchor_not_found', 'Match the passage exactly, including accents and spacing.'],
  ['anchor_not_unique', 'Choose a phrase appearing exactly once in its passage.'],
  ['source_copied', 'Paraphrase the source in claim text.'],
  ['external_copied', 'Keep archive wording out of external context.'],
  ['too_many_claims', 'Combine related points into fewer claims.'],
  ['too_many_claim_sources', 'Reduce the sources per claim.'],
  ['too_many_source_pairs', 'Reduce the total number of citations.'],
  ['draft_length', 'Shorten the entire JSON draft.'],
  ['rendered_length', 'Shorten prose and leave more space for references.'],
  ['length', 'Shorten the answer.'],
])

function repairGuide({ attempt, reason, detail }: Repair) {
  const code = detail && repairHints.has(detail) ? detail : reason
  const hint = repairHints.get(code) ?? 'Follow the citation rules above.'
  return `Repair attempt ${attempt} of ${maxRepairAttempts} (${reason}, ${code}). ${hint} Rewrite ONLY the final JSON answer without calling any tools. Preserve verified handles and verbatim anchors from passages already opened this turn.`
}

function stepGuide(reads: number, repair?: Repair) {
  if (repair) return repairGuide(repair)
  if (!reads)
    return 'Answer now from verified passages only. If insufficient, say so and suggest a narrower question.'
  return `Remaining reads: ${reads}. Prioritize decisive passages and answer as soon as you can.`
}

function remainingReads(archive: number, web: number, repair?: Repair) {
  const reads = repair ? 0 : maxSteps - archive - web - 1
  if (!reads && !archive) throw new ConversationError('limit')
  return reads
}

export function inference(
  messages: Message[],
  steps: Step[],
  scope: Reading['scope'],
  {
    time,
    web = new WebActions(),
    limits = dashboardLimits,
    repair,
    timeoutMs,
    frozenMessages,
  }: {
    time: string
    web?: WebActions
    limits?: Citations['limits']
    repair?: Repair
    timeoutMs?: number
    frozenMessages?: Message[]
  },
) {
  const reads = remainingReads(steps.length, web.used, repair)
  const input = {
    messages: frozenMessages ?? messages,
    ...(timeoutMs !== undefined && { timeoutMs }),
    steps,
    final: reads === 0,
    tools: reads ? tools : [],
    guide:
      time +
      '\n' +
      guide +
      `\nKeep the draft within ${limits.draft} characters including JSON. Leave room for references within ${limits.answer} displayed characters.\n` +
      web.guide(!reads) +
      '\nAccess includes notes, reflections, poems' +
      (scope === 'with-diaries' ? ' and diaries.' : '. Diaries excluded.') +
      '\nState any gaps in coverage. ' +
      stepGuide(reads, repair),
  }
  const remaining = inferenceFrameLimit - Buffer.byteLength(JSON.stringify(input))
  if (remaining < 0) throw new ConversationError('limit')
  if (!frozenMessages && web.used) input.messages = [...messages, ...web.messages(remaining)]
  return input
}

function execute(
  { rows }: Reading,
  call: Exclude<Decision, { answer: string }>,
  citations: Citations,
) {
  switch (call.name) {
    case 'browse_originals': {
      const { offset } = catalog.parse(call.input)
      const items = Array.from(rows.values())
        .slice(offset, offset + 25)
        .map((row) => ({
          entryId: row.id,
          title: row.title,
          kind: row.kind,
          ...sourceDates(row),
        }))
      return { items, nextOffset: offset + items.length < rows.size ? offset + items.length : null }
    }
    case 'search_originals': {
      const { matches, nextOffset } = searchPage(rows, pageInput.parse(call.input))
      return {
        matches: matches.map((match) => ({
          ...match,
          ...sourceDates(rows.get(match.entryId)!),
        })),
        nextOffset,
      }
    }
    case 'reread_original': {
      const passage = rereadOriginal(rows, readInput.parse(call.input))
      return { ...citations.open(passage), ...sourceDates(passage) }
    }
    default:
      return withhold('tool_input')
  }
}

type Authorized = () => Promise<boolean>
export type Infer = (
  input: Inference,
  signal: AbortSignal,
  authorized: Authorized,
) => Promise<Decision>

type Turn = {
  web?: WebTools
  messages: Message[]
  question: string
  scope: Reading['scope']
  start: number
  multipart: boolean
  infer: (input: Inference, authorized: Authorized) => Promise<Decision>
  check: () => Promise<Reading>
}

type Release = (
  answer: string,
  rows: Reading['rows'],
  step: number,
  messages: Message[],
) => Promise<ReturnType<Citations['release']>>

export async function readReply(turn: Turn) {
  const { messages, question, scope, start, multipart, infer, check, web: tools } = turn
  const time = turnTime(start)
  const steps: Step[] = []
  const web = new WebActions(tools)
  const citations = new Citations(multipart, web)
  const options = { time, web, limits: citations.limits }
  const repairReasons: RepairableReason[] = []

  const remainingTime = () => Math.floor(start + thinking - Date.now())

  async function decide(
    step: number,
    previous?: { error: unknown; repair: Repair; messages: Message[] },
  ) {
    const { stillAuthorized } = await check()
    const remaining = remainingTime()
    if (remaining <= 0) throw new ConversationError('timeout')
    if (previous && remaining <= minRepairBudgetMs) throw previous.error
    const input = inference(messages, steps, scope, {
      ...options,
      repair: previous?.repair,
      frozenMessages: previous?.messages,
      timeoutMs: Math.min(thinking, remaining),
    })
    if (previous) {
      repairReasons.push(previous.repair.reason)
      enrichWideEvent({
        repairAttempts: repairReasons.length,
        repairReasons: [previous.repair.reason],
      })
    } else enrichWideEvent({ steps: step })
    const result = await infer(input, stillAuthorized)
      .then(decision.parse)
      .catch((error: unknown) => providerFailure(error, step))
    return { result, current: await check(), final: input.final, messages: input.messages }
  }

  const release: Release = async (answer, rows, step, frozenMessages) => {
    try {
      return citations.release(answer, rows, steps.length + web.used > 0, question)
    } catch (error) {
      const failure = steps.length ? repairableFailure(error) : undefined
      if (
        !failure ||
        repairReasons.length >= maxRepairAttempts ||
        remainingTime() <= minRepairBudgetMs
      )
        throw error
      const repair = { attempt: repairReasons.length + 1, ...failure }
      const { result, current } = await decide(step, { error, repair, messages: frozenMessages })
      if (!('answer' in result)) throw new ConversationError('limit')
      await web.handle(result.answer, true)
      return release(result.answer, current.rows, step, frozenMessages)
    }
  }

  while (steps.length + web.used < maxSteps) {
    const step = steps.length + web.used + 1
    const { result, current, final, messages: visible } = await decide(step)
    if ('answer' in result) {
      if (await web.handle(result.answer, final)) continue
      return release(result.answer, current.rows, step, visible)
    }
    if (final) break
    steps.push({ ...result, result: execute(current, result, citations) })
  }
  throw new ConversationError('limit')
}
