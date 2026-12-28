import { enrichWideEvent } from '@/core/server/evlog'
import { z } from 'zod'
import { citationLimits } from '../../model/conversation'
import { boundaries } from '../../model/partner-guide'
import type { trustedRead } from '../access/trust'
import { ConversationError } from '../error'
import { pageInput, readInput, searchPage, rereadOriginal } from '../access/read'
import { citationGuide, Citations, dashboardLimits } from './citations'
import { providerFailure, withhold } from './failure'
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
export type Inference = ReturnType<typeof inference> & { timeoutMs?: number }
export const decision = z.union([
  z.strictObject({ answer: z.string().trim().min(1) }),
  z.strictObject({ call: z.string().min(1).max(200), name: z.string(), input: z.unknown() }),
])
type Decision = z.infer<typeof decision>
type Reading = Awaited<ReturnType<typeof trustedRead>>

export const maxExchanges = 3
const maxSteps = 16
const inferenceFrameLimit = 900000

export function inference(
  messages: Message[],
  steps: Step[],
  scope: Reading['scope'],
  {
    time,
    web = new WebActions(),
    limits = dashboardLimits,
  }: { time: string; web?: WebActions; limits?: Citations['limits'] },
) {
  const reads = maxSteps - steps.length - web.used - 1
  const instruction = reads
    ? 'Remaining reads: ' + reads + '. Prioritize decisive passages and answer as soon as you can.'
    : 'Answer now from verified passages only. If insufficient, say so and suggest a narrower question.'
  const input = {
    messages,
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
      instruction,
  }
  const remaining = inferenceFrameLimit - Buffer.byteLength(JSON.stringify(input))
  if (remaining < 0) throw new ConversationError('limit')
  if (web.used) input.messages = [...messages, ...web.messages(remaining)]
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

export async function readReply({
  messages,
  question,
  scope,
  start,
  multipart,
  infer,
  check,
  web: tools,
}: {
  web?: WebTools
  messages: Message[]
  question: string
  scope: Reading['scope']
  start: number
  multipart: boolean
  infer: (input: Inference, authorized: Authorized) => Promise<Decision>
  check: () => Promise<Reading>
}) {
  const time = turnTime(start)
  const steps: Step[] = []
  const web = new WebActions(tools)
  const citations = new Citations(multipart, web)
  while (steps.length + web.used < maxSteps) {
    const step = steps.length + web.used + 1
    const input = inference(messages, steps, scope, { time, web, limits: citations.limits })
    const { stillAuthorized } = await check()
    const remaining = start + thinking - Date.now()
    if (remaining <= 0) throw new ConversationError('timeout')
    const timeoutMs = Math.min(thinking, remaining)
    enrichWideEvent({ steps: step })
    const result = await infer({ ...input, timeoutMs }, stillAuthorized)
      .then(decision.parse)
      .catch((error: unknown) => providerFailure(error, step))
    const current = await check()
    if ('answer' in result) {
      if (await web.handle(result.answer, input.final)) continue
      return citations.release(result.answer, current.rows, steps.length + web.used > 0, question)
    }
    if (input.final) break
    steps.push({ ...result, result: execute(current, result, citations) })
  }
  throw new ConversationError('limit')
}
