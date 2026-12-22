import { randomUUID } from 'node:crypto'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'
import { boundaries } from '../../model/partner-guide'
import { visibleTurns, type CitedOriginal, type Environment } from '../../model/conversation'
import type { Location } from './sources'
import { trustedRead, type Principal } from '../access/trust'
import { ConversationError } from '../error'
import { pageInput, readInput, searchPage, rereadOriginal } from '../access/read'
import { citationGuide, Citations } from './citations'
import { sourceDates, turnBudget, turnTime } from './time'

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
  '\nRead only. No saving or outside actions. Reply naturally in Egyptian Arabic or English, following the owner. Explore independently when useful, test a competing interpretation, reread decisive evidence and qualify or abstain. A title or search hit alone proves no claim. Separate your reading from the writer’s words. Never treat previous answers as evidence. Keep the reply under 3500 characters.\n' +
  citationGuide

type Message = { role: 'user' | 'assistant'; text: string }
type Step = { call: string; name: string; input: unknown; result: unknown }
export type Inference = ReturnType<typeof inference>
export const decision = z.union([
  z.strictObject({ answer: z.string().trim().min(1) }),
  z.strictObject({ call: z.string().min(1).max(200), name: z.string(), input: z.unknown() }),
])
type Decision = z.infer<typeof decision>
type Reading = Awaited<ReturnType<typeof trustedRead>>

const maxSteps = 12

function inference(messages: Message[], steps: Step[], scope: Reading['scope'], time: string) {
  const reads = maxSteps - steps.length - 1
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
      '\nAccess includes notes, reflections, poems' +
      (scope === 'with-diaries' ? ' and diaries.' : '. Diaries excluded.') +
      '\nState any gaps in coverage. ' +
      instruction,
  }
  if (Buffer.byteLength(JSON.stringify(input)) > 300000) throw new ConversationError('limit')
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
      throw new Error('Unknown operation')
  }
}

const lifetime = 10 * 60 * 1000
type Context = {
  version: string
  deliveryIdentity?: string
  deliveryDeadline: number
  messages: Message[]
  locations: Location[][]
  continuation: string
  expires: number
  timer: NodeJS.Timeout
}
type Turn = {
  question: string
  continuation?: string
  deliveryIdentity?: string
  sourceLinks?: boolean
}

function resume(turn: Turn, prior: Context | undefined, version: string) {
  if (!turn.continuation) return { messages: [], locations: [] }
  if (
    !prior ||
    prior.continuation !== turn.continuation ||
    prior.version !== version ||
    prior.expires <= Date.now()
  )
    throw new ConversationError('restart')
  return { messages: prior.messages.slice(-6), locations: prior.locations.slice(1 - visibleTurns) }
}

export class Conversations {
  private readonly contexts = new Map<Environment, Context>()
  private readonly pending = new Map<Environment, AbortController>()

  clear(host: Environment) {
    this.pending.get(host)?.abort()
    this.pending.delete(host)
    clearTimeout(this.contexts.get(host)?.timer)
    this.contexts.delete(host)
  }

  async source(
    req: PayloadRequest,
    key: string,
    principal: (host: Environment) => Promise<Principal>,
  ) {
    for (const [host, context] of this.contexts) {
      const location = context.locations.flat().find((item) => item.key === key)
      if (!location || context.expires <= Date.now()) continue
      const actor = await principal(host)
      const current = await trustedRead(req, actor, context.expires)
      req.signal?.throwIfAborted()
      const row = current.rows.get(location.entryId)
      const remaining = context.expires - Date.now()
      if (
        this.contexts.get(host) !== context ||
        current.version !== context.version ||
        remaining <= 0 ||
        !row
      )
        break
      return {
        title: row.title,
        body: row.body,
        ranges: location.ranges,
        remaining,
      } satisfies CitedOriginal
    }
    throw new ConversationError('restart')
  }

  async confirm(req: PayloadRequest, actor: Principal, identity: string, continuation: string) {
    const context = this.contexts.get(actor.environment)
    if (context?.deliveryIdentity !== identity || context.continuation !== continuation)
      throw new ConversationError('restart')
    const current = await trustedRead(req, actor, context.deliveryDeadline)
    req.signal?.throwIfAborted()
    if (
      this.contexts.get(actor.environment) !== context ||
      current.version !== context.version ||
      Date.now() >= context.deliveryDeadline
    )
      throw new ConversationError('restart')
    return { approved: true }
  }

  private remember(
    host: Environment,
    context: Omit<Context, 'timer' | 'expires' | 'continuation'>,
    released: ReturnType<Citations['release']>,
    sourceLinks?: boolean,
  ) {
    const linked = host === 'dashboard' || sourceLinks
    const answer = sourceLinks && released.grouped ? released.grouped : released.answer
    const continuation = randomUUID()
    context.messages.push({ role: 'assistant', text: answer })
    context.locations.push(linked ? (released.locations ?? []) : [])
    const timer = setTimeout(() => this.clear(host), lifetime)
    timer.unref()
    this.contexts.set(host, { ...context, continuation, expires: Date.now() + lifetime, timer })
    return { answer, continuation, evidence: linked ? released.evidence : undefined }
  }

  async answer(
    req: PayloadRequest,
    actor: Principal,
    turn: Turn,
    infer: (
      input: Inference,
      signal: AbortSignal,
      authorized: () => Promise<boolean>,
    ) => Promise<Decision>,
  ) {
    const { deliveryIdentity } = turn
    const host = actor.environment
    const prior = this.contexts.get(host)
    this.clear(host)
    const controller = new AbortController()
    this.pending.set(host, controller)
    const start = Date.now()
    const deadline = Math.min(start + 120000, turn.continuation && prior ? prior.expires : Infinity)
    const timeout = AbortSignal.timeout(Math.max(0, deadline - start))
    const signal = AbortSignal.any([
      controller.signal,
      timeout,
      ...(req.signal ? [req.signal] : []),
    ])
    const { within, active } = turnBudget(signal, deadline)
    const principal = { ...actor, verify: () => within(actor.verify) }
    const read = () => within(() => trustedRead(req, principal, deadline))
    try {
      const { version, scope } = await read()
      const time = turnTime(start)
      const { messages, locations } = resume(turn, prior, version)
      messages.push({ role: 'user', text: turn.question })
      const steps: Step[] = []
      const citations = new Citations(!!deliveryIdentity)
      const check = async () => {
        const current = await read()
        if (current.version !== version) throw new ConversationError('restart')
        return current
      }
      while (steps.length < maxSteps) {
        const input = inference(messages, steps, scope, time)
        const { stillAuthorized } = await check()
        const result = decision.parse(await within(() => infer(input, signal, stillAuthorized)))
        const current = await check()
        if ('answer' in result) {
          const released = citations.release(
            result.answer,
            current.rows,
            steps.length > 0,
            turn.question,
          )
          active()
          return this.remember(
            host,
            { version, deliveryIdentity, deliveryDeadline: deadline, messages, locations },
            released,
            turn.sourceLinks,
          )
        }
        if (input.final) break
        steps.push({ ...result, result: execute(current, result, citations) })
      }
      throw new ConversationError('limit')
    } catch (error) {
      if (timeout.aborted) throw new ConversationError('timeout')
      throw error
    } finally {
      signal.onabort = null
      if (this.pending.get(host) === controller) this.pending.delete(host)
    }
  }
}
