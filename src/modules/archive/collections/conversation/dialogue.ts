import { randomUUID } from 'node:crypto'
import type { PayloadRequest } from 'payload'
import { z } from 'zod'
import { boundaries } from '../../model/partner-guide'
import type { Environment } from '../../model/conversation'
import { trustedRead, type Principal } from '../access/trust'
import { pageInput, readInput, searchPage, rereadOriginal } from '../access/read'

const catalog = z.strictObject({ offset: z.int().nonnegative().default(0) })
const operations = [
  [
    'browse_originals',
    'List the next 25 authorized originals, with titles and dates. Follow nextOffset.',
    catalog,
  ],
  [
    'search_originals',
    'Find literal text. A non-null nextOffset means more matches. Repeat the same term with that offset or narrow the term. Try variants, translations and opposites. Zero hits cannot rule them out.',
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
  '\nRead only. No saving or outside actions. Reply naturally in Egyptian Arabic or English, following the owner. You may talk without reading. Explore independently when useful, test a competing interpretation, reread decisive evidence, cite dates and entry numbers and qualify or abstain. A title or search hit alone proves no claim. Separate your reading from the writer’s words. Never treat previous answers as evidence. Keep the reply under 3500 characters.'

type Message = { role: 'user' | 'assistant'; text: string }
type Step = { call: string; name: string; input: unknown; result: unknown }
export type Inference = { guide: string; tools: typeof tools; messages: Message[]; steps: Step[] }
export const decision = z.union([
  z.strictObject({ answer: z.string().trim().min(1).max(4000) }),
  z.strictObject({ call: z.string().min(1).max(200), name: z.string(), input: z.unknown() }),
])
type Decision = z.infer<typeof decision>
type Reading = Awaited<ReturnType<typeof trustedRead>>

function execute({ rows }: Reading, call: Exclude<Decision, { answer: string }>) {
  switch (call.name) {
    case 'browse_originals': {
      const { offset } = catalog.parse(call.input)
      const items = Array.from(rows.values())
        .slice(offset, offset + 25)
        .map(({ id, title, kind, writtenAt, occurredAt }) => ({
          entryId: id,
          title,
          kind,
          writtenAt,
          occurredAt,
        }))
      return { items, nextOffset: offset + items.length < rows.size ? offset + items.length : null }
    }
    case 'search_originals':
      return searchPage(rows, pageInput.parse(call.input))
    case 'reread_original':
      return rereadOriginal(rows, readInput.parse(call.input))
    default:
      throw new Error('Unknown operation')
  }
}

const lifetime = 10 * 60 * 1000
type Context = {
  version: string
  messages: Message[]
  continuation: string
  expires: number
  timer: NodeJS.Timeout
}
type Turn = { question: string; continuation?: string }

function resume(turn: Turn, prior: Context | undefined, version: string) {
  if (!turn.continuation) return []
  if (
    !prior ||
    prior.continuation !== turn.continuation ||
    prior.version !== version ||
    prior.expires <= Date.now()
  )
    throw new Error('Start again')
  return prior.messages.slice(-6)
}

function turnBudget(signal: AbortSignal, deadline: number) {
  const cancelled = new Promise<never>((_, reject) => {
    signal.onabort = () => reject(signal.reason)
  })
  function active() {
    signal.throwIfAborted()
    if (Date.now() >= deadline) throw new Error('Expired')
  }
  return async <T>(work: () => Promise<T>) => {
    active()
    const result = await Promise.race([work(), cancelled])
    active()
    return result
  }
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

  async answer(
    req: PayloadRequest,
    actor: Principal,
    turn: Turn,
    infer: (input: Inference, signal: AbortSignal) => Promise<Decision>,
  ) {
    const host = actor.environment
    const prior = this.contexts.get(host)
    this.clear(host)
    const controller = new AbortController()
    this.pending.set(host, controller)
    const start = Date.now()
    const deadline = Math.min(start + 120000, turn.continuation && prior ? prior.expires : Infinity)
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(Math.max(0, deadline - start)),
      ...(req.signal ? [req.signal] : []),
    ])
    const within = turnBudget(signal, deadline)
    const principal = { ...actor, verify: () => within(actor.verify) }
    const read = () => within(() => trustedRead(req, principal, deadline))
    try {
      const { version, scope } = await read()
      const messages = resume(turn, prior, version)
      messages.push({ role: 'user', text: turn.question })
      const steps: Step[] = []
      const check = async () => {
        const current = await read()
        if (current.version !== version) throw new Error('Changed')
        return current
      }
      for (let i = 0; i < 12; i++) {
        const input = {
          messages,
          steps,
          tools,
          guide:
            guide +
            '\nAccess includes notes, reflections, poems' +
            (scope === 'with-diaries' ? ' and diaries.' : '. Diaries excluded.'),
        }
        if (Buffer.byteLength(JSON.stringify(input)) > 300000) throw new Error('Context full')
        await check()
        const result = decision.parse(await within(() => infer(input, signal)))
        const current = await check()
        if ('answer' in result) {
          const continuation = randomUUID()
          messages.push({ role: 'assistant', text: result.answer })
          const timer = setTimeout(() => this.clear(host), lifetime)
          timer.unref()
          this.contexts.set(host, {
            version,
            messages,
            continuation,
            expires: Date.now() + lifetime,
            timer,
          })
          return { answer: result.answer, continuation }
        }
        steps.push({ ...result, result: execute(current, result) })
      }
      throw new Error('Turn limit')
    } finally {
      signal.onabort = null
      if (this.pending.get(host) === controller) this.pending.delete(host)
    }
  }
}
