import { randomUUID } from 'node:crypto'
import type { PayloadRequest } from 'payload'
import {
  idleWindow,
  visibleTurns,
  type CitedOriginal,
  type Control,
  type Environment,
  type Mode,
} from '../../model/conversation'
import type { Location } from './sources'
import { trustedRead, type Principal } from '../access/trust'
import { ConversationError } from '../error'
import { turnBudget } from './time'
import { maxExchanges, readReply, type Message, type Infer } from './dialogue'

type Context = {
  mode: Mode
  version: string
  deliveryIdentity?: string
  deliveryDeadline: number
  messages: Message[]
  locations: Location[][]
  continuation: string
  expires: number
}
type Session = {
  host: Environment
  boundary: string
  context?: Context
  pending?: AbortController
  timer?: NodeJS.Timeout
  expires: number
}
type Turn = ({ question: string } | { mode: Mode }) & {
  boundary?: string
  continuation?: string
  deliveryIdentity?: string
  sourceLinks?: boolean
}

function resume(turn: Turn, prior: Context | undefined, version: string) {
  if (!turn.continuation) return { mode: 'new' as const, messages: [], locations: [] }
  if (!prior || prior.version !== version || prior.expires <= Date.now())
    throw new ConversationError('restart')
  return {
    mode: prior.mode,
    messages: prior.messages.slice(-2 * maxExchanges),
    locations: prior.locations.slice(1 - visibleTurns),
  }
}

function formatReply(
  released: Awaited<ReturnType<typeof readReply>>,
  mode: Mode,
  host: Environment,
  sourceLinks?: boolean,
) {
  const linked = mode !== 'incognito' && (host === 'dashboard' || sourceLinks)
  const answer = linked && sourceLinks && released.grouped ? released.grouped : released.answer
  return {
    answer,
    evidence: linked ? released.evidence : undefined,
    ranges: linked ? (released.locations ?? []) : [],
  }
}

export class Conversations {
  private readonly sessions = new Map<string, Session>()

  clear(host: Environment) {
    for (const [key, session] of this.sessions) if (session.host === host) this.retire(key, session)
  }

  private retire(key: string, session: Session) {
    if (this.sessions.get(key) !== session) return
    this.sessions.delete(key)
    clearTimeout(session.timer)
    session.pending?.abort()
  }

  private renew(key: string, session: Session) {
    clearTimeout(session.timer)
    session.expires = Date.now() + idleWindow
    session.timer = setTimeout(() => this.retire(key, session), idleWindow)
    session.timer.unref()
  }

  private session(actor: Principal) {
    const host = actor.environment
    const key = host === 'telegram' ? host : actor.session
    const prior = this.sessions.get(key)
    if (prior && prior.expires > Date.now()) return { key, session: prior }
    if (prior) this.retire(key, prior)
    const session: Session = { host, boundary: randomUUID(), expires: 0 }
    this.sessions.set(key, session)
    this.renew(key, session)
    return { key, session }
  }

  boundary(actor: Principal) {
    const { boundary, expires } = this.session(actor).session
    return { boundary, remaining: Math.max(0, expires - Date.now()) }
  }

  guardDashboardAsk(turn?: Control) {
    if (turn?.action !== 'ask' || turn.boundary) return
    const before = new Map<string, string>()
    for (const [id, session] of this.sessions) {
      if (session.host === 'dashboard') before.set(id, session.boundary)
    }
    return (actor: Principal) => {
      if (before.get(actor.session) !== this.sessions.get(actor.session)?.boundary)
        throw new ConversationError('restart')
    }
  }

  async source(
    req: PayloadRequest,
    key: string,
    principal: (host: Environment) => Promise<Principal>,
  ) {
    for (const [id, session] of this.sessions) {
      const { context, host } = session
      if (!context) continue
      const location = context.locations.flat().find((item) => item.key === key)
      if (!location || context.expires <= Date.now()) continue
      const actor = await principal(host)
      const current = await trustedRead(req, actor, context.expires)
      req.signal?.throwIfAborted()
      const row = current.rows.get(location.entryId)
      const remaining = context.expires - Date.now()
      if (
        this.sessions.get(id)?.context !== context ||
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
    const context = this.sessions.get(actor.environment)?.context
    if (context?.deliveryIdentity !== identity || context.continuation !== continuation)
      throw new ConversationError('restart')
    const current = await trustedRead(req, actor, context.deliveryDeadline)
    req.signal?.throwIfAborted()
    if (
      this.sessions.get(actor.environment)?.context !== context ||
      current.version !== context.version ||
      Date.now() >= context.deliveryDeadline
    )
      throw new ConversationError('restart')
    return { approved: true }
  }

  private begin(actor: Principal, turn: Turn) {
    const { key, session } = this.session(actor)
    const prior = session.context
    if (
      (turn.boundary && turn.boundary !== session.boundary) ||
      (turn.continuation &&
        (session.pending || (prior && turn.continuation !== prior.continuation)))
    )
      throw new ConversationError('restart')
    session.pending?.abort()
    session.context = undefined
    if ('mode' in turn || session.host === 'telegram') session.boundary = randomUUID()
    if (!turn.continuation) this.renew(key, session)
    const controller = new AbortController()
    session.pending = controller
    return { key, session, prior, controller }
  }

  async answer(req: PayloadRequest, actor: Principal, turn: Turn, infer: Infer) {
    const { deliveryIdentity } = turn
    const { key, session, prior, controller } = this.begin(actor, turn)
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
      const remember = (mode: Mode, messages: Message[], locations: Location[][]) => {
        active()
        const continuation = randomUUID()
        this.renew(key, session)
        session.context = {
          mode,
          version,
          deliveryIdentity,
          deliveryDeadline: deadline,
          messages,
          locations,
          continuation,
          expires: session.expires,
        }
        return continuation
      }
      if ('mode' in turn) {
        const continuation = remember(turn.mode, [], [])
        return { mode: turn.mode, continuation, boundary: session.boundary }
      }

      const { mode, messages, locations } = resume(turn, prior, version)
      messages.push({ role: 'user', text: turn.question })
      const released = await readReply({
        messages,
        question: turn.question,
        scope,
        start,
        multipart: !!deliveryIdentity,
        infer: (input, authorized) => within(() => infer(input, signal, authorized)),
        check: async () => {
          const current = await read()
          if (current.version !== version) throw new ConversationError('restart')
          return current
        },
      })
      const { answer, evidence, ranges } = formatReply(
        released,
        mode,
        session.host,
        turn.sourceLinks,
      )
      messages.push({ role: 'assistant', text: answer })
      locations.push(ranges)
      return { answer, continuation: remember(mode, messages, locations), evidence }
    } catch (error) {
      if (timeout.aborted) throw new ConversationError('timeout')
      throw error
    } finally {
      signal.onabort = null
      if (session.pending === controller) session.pending = undefined
    }
  }
}
