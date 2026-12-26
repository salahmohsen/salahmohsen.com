import { randomUUID } from 'node:crypto'
import type { PayloadRequest } from 'payload'
import {
  idleWindow,
  type CitedOriginal,
  type Control,
  type Environment,
  type Mode,
} from '../../model/conversation'
import type { Location } from './sources'
import { trustedRead, type Principal } from '../access/trust'
import { ConversationError } from '../error'
import { observed, pollInterrupted } from './failure'
import { thinking, turnBudget } from './time'
import { resume, formatReply, telegramFailure, type Context, type Turn } from './turn'
import { readReply, type Message, type Infer } from './dialogue'

const retention = 60000

type Pending = {
  controller: AbortController
  id: string
  identity: string
  result?: { context: Context; reply: ReturnType<typeof formatReply> }
  failure?: string
  admission?: string
}
type Session = {
  host: Environment
  boundary: string
  context?: Context
  pending?: Pending
  timer?: NodeJS.Timeout
  expires: number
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
    session.pending?.controller.abort()
    session.pending = undefined
  }

  private renew(key: string, session: Session, duration = idleWindow) {
    clearTimeout(session.timer)
    session.expires = Date.now() + duration
    session.timer = setTimeout(() => this.retire(key, session), duration)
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
    session.pending?.controller.abort()
    session.context = undefined
    if ('mode' in turn || session.host === 'telegram') session.boundary = randomUUID()
    this.renew(key, session)
    const pending: Pending = {
      id: randomUUID(),
      identity: turn.identity,
      admission: turn.admission,
      controller: new AbortController(),
    }
    session.pending = pending
    return { key, session, prior, pending }
  }

  private admitted(admission: string, turnId?: string) {
    for (const session of this.sessions.values()) {
      const pending = session.pending
      if (pending?.admission !== admission || (turnId && pending.id !== turnId)) continue
      return { session, pending }
    }
  }

  canPoll(admission: string, turnId: string) {
    const match = this.admitted(admission, turnId)
    return !!match && match.session.expires > Date.now()
  }

  cancel(admission: string, turnId?: string) {
    const match = this.admitted(admission, turnId)
    if (!match) throw new ConversationError('restart')
    match.pending.controller.abort()
    match.session.pending = undefined
    return { status: 'cancelled' }
  }

  private release(key: string, session: Session, pending: Pending) {
    if (
      session.pending !== pending ||
      this.sessions.get(key) !== session ||
      session.expires <= Date.now()
    )
      throw new ConversationError('restart')
    this.renew(key, session)
    session.pending = undefined
  }

  private discard(session: Session, pending: Pending) {
    if (session.pending === pending) session.pending = undefined
  }
  async control(
    req: PayloadRequest,
    actor: Principal,
    identity: string,
    input: { turnId: string; signal: AbortSignal },
  ) {
    const { key, session } = this.session(actor)
    const pending = session.pending
    if (pending?.id !== input.turnId || identity !== pending.identity)
      throw new Error('Unavailable')
    if (pending.failure) {
      session.pending = undefined
      return { status: 'failed', error: pending.failure }
    }
    if (!pending.result) return { status: 'running' }
    const { context, reply } = pending.result
    try {
      const current = await trustedRead(req, actor, session.expires)
      if (current.version !== context.version) throw new ConversationError('restart')
      input.signal.throwIfAborted()
      this.release(key, session, pending)
      context.expires = session.expires
      context.deliveryDeadline = Date.now() + 120000
      session.context = context
      return {
        status: 'completed',
        answer: reply.answer,
        evidence: reply.evidence,
        continuation: context.continuation,
      }
    } catch (error) {
      if (pollInterrupted(input.signal, error)) return { status: 'running' }
      this.discard(session, pending)
      throw error
    }
  }

  async answer(req: PayloadRequest, actor: Principal, turn: Turn, infer: Infer) {
    const { key, session, prior, pending } = this.begin(actor, turn)
    const start = Date.now()
    const deadline = start + thinking
    const timeout = AbortSignal.timeout(thinking)
    const signal = AbortSignal.any([pending.controller.signal, timeout])
    const { within, active } = turnBudget(signal, deadline)
    const principal = { ...actor, verify: () => within(actor.verify) }
    const read = (until = deadline) => within(() => trustedRead(req, principal, until))
    try {
      const { version, scope } = await read(start + 1500)
      turn.signal.throwIfAborted()
      const context = (mode: Mode, messages: Message[], locations: Location[][]) => ({
        mode,
        version,
        deliveryIdentity: turn.deliveryIdentity,
        deliveryDeadline: Date.now() + 120000,
        messages,
        locations,
        continuation: randomUUID(),
        expires: session.expires,
      })
      if ('mode' in turn) {
        session.context = context(turn.mode, [], [])
        session.pending = undefined
        signal.onabort = null
        return {
          mode: turn.mode,
          continuation: session.context.continuation,
          boundary: session.boundary,
        }
      }
      const { mode, messages, locations } = resume(turn, prior, version)
      messages.push({ role: 'user', text: turn.question })
      const run = observed(session.host, async () => {
        const released = await readReply({
          messages,
          question: turn.question,
          scope,
          start,
          multipart: !!turn.deliveryIdentity,
          infer: (input, authorized) => within(() => infer(input, signal, authorized)),
          check: async () => {
            const current = await read()
            if (current.version !== version) throw new ConversationError('restart')
            return current
          },
        })
        active()
        const reply = formatReply(released, mode, session.host, turn.sourceLinks)
        messages.push({ role: 'assistant', text: reply.answer })
        locations.push(reply.ranges)
        pending.result = { context: context(mode, messages, locations), reply }
      })
      void run()
        .catch((error: unknown) => {
          pending.failure =
            session.host === 'dashboard' ? 'Unavailable' : telegramFailure(timeout, error)
        })
        .finally(() => {
          signal.onabort = null
          if (session.pending === pending) this.renew(key, session, retention)
        })
      return { turnId: pending.id, pollAfterMs: 2000 }
    } catch (error) {
      signal.onabort = null
      this.discard(session, pending)
      throw error
    }
  }
}
