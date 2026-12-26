import type { Endpoint, PayloadRequest } from 'payload'
import { z } from 'zod'
import {
  control,
  conversationPath,
  environment,
  type Connection,
  type Control,
  type Environment,
} from '../../model/conversation'
import { trustedReader, ownerRequest, denied, reply } from '../owner-request'
import { setTrust, status, type Principal } from '../access/trust'
import { ConversationError } from '../error'
import { digest } from '../knowledge/engine'
import { Conversations } from './sessions'
import { observed, withhold } from './failure'
import type { Admission, Broker } from './broker'

const closed = () => reply({ error: 'Unavailable' }, 409)
const event = z.strictObject({ turn: z.uuid(), confirm: z.uuid().optional() })
function refuse(): never {
  return withhold('identity_recheck')
}

function dashboard(req: PayloadRequest, owner: number) {
  if (req.headers.has('authorization') || !req.headers.has('cookie')) return refuse()
  const session = (user: PayloadRequest['user']) => {
    if (
      user?.collection !== 'users' ||
      user.id !== owner ||
      !('_sid' in user) ||
      typeof user._sid !== 'string'
    )
      return refuse()
    return user._sid
  }
  const sid = session(req.user)
  return {
    owner,
    environment: 'dashboard',
    destination: 'dashboard',
    session: sid,
    verify: async () => {
      const { user } = await req.payload.auth({ headers: req.headers })
      if (session(user) !== sid) refuse()
    },
  } satisfies Principal
}

function telegramRoute(
  owner: number,
  pin: string | undefined,
  answer: ReturnType<typeof service>['answer'],
) {
  return async (req: PayloadRequest) => {
    const user = trustedReader(req, pin)
    const parsed = event.safeParse(await req.json?.().catch(() => null))
    if (!user || !pin?.startsWith([owner, user.id, ''].join(':')) || !parsed.success)
      return denied()
    try {
      const { turn, confirm } = parsed.data
      return reply(
        await answer(
          req,
          {
            owner,
            environment: 'telegram',
            destination: pin,
            session: pin,
            reader: user.id,
            verify: async () => {
              const { user: current } = await req.payload.auth({ headers: req.headers })
              if (
                current?.collection !== 'agents' ||
                current.id !== user.id ||
                !current.scopedReader
              )
                refuse()
            },
          },
          { environment: 'telegram', turn, confirm },
        ),
      )
    } catch (error) {
      if (error instanceof ConversationError) return reply({ error: error.reason }, 409)
      return closed()
    }
  }
}
function inspector(owner: number, broker?: Broker, pin?: string) {
  return async (admission: Admission) => {
    if (!broker) return refuse()
    const live = await broker.inspect(admission).catch((error: unknown) => {
      if (error instanceof ConversationError) throw error
      return withhold('broker_inspect')
    })
    if (
      live.owner !== owner ||
      live.environment !== admission.environment ||
      live.turn !== admission.turn
    )
      return refuse()
    if (live.environment === 'telegram' && (!pin || !live.binding.startsWith(pin + ':')))
      return refuse()
    return live
  }
}
function inferenceFor(
  broker: Broker,
  admission: Admission,
  live: Awaited<ReturnType<Broker['inspect']>>,
) {
  const session = { ...admission, instance: live.instance }
  let typing = admission.environment === 'telegram' && live.typing
  const stop = () => {
    typing = false
  }
  const infer: Parameters<Conversations['answer']>[3] = (details, signal, authorized) =>
    broker.infer(session, details, signal, typing ? { authorized, stop } : undefined)
  return infer
}

function sourcePrincipal(actor: Principal, inspect: ReturnType<typeof inspector>, pin?: string) {
  return async (environment: Environment) => {
    const live = await inspect({ environment })
    const telegram = environment === 'telegram'
    return {
      owner: actor.owner,
      environment,
      destination: live.binding,
      session: digest([telegram ? pin : actor.session, live.instance]),
      reader: telegram ? Number(pin?.split(':')[1]) : undefined,
      verify: async () => {
        await actor.verify()
        const current = await inspect({ environment })
        if (current.instance !== live.instance || current.binding !== live.binding) refuse()
      },
    }
  }
}

function telegramInput(live: Awaited<ReturnType<Broker['inspect']>>) {
  if (!live.reset) return { question: live.question ?? refuse(), continuation: live.continuation }
  if (!live.turn || !live.multipart || live.question || live.continuation) return refuse()
  return { mode: live.reset }
}

async function connection(
  inspect: ReturnType<typeof inspector>,
  req: PayloadRequest,
  actor: Principal,
  host: Environment,
) {
  const [active, live] = await Promise.all([
    status(req, actor, host),
    inspect({ environment: host }).catch(() => null),
  ])
  return {
    environment: host,
    available: !!live && (!active || live.binding === active.destination),
    granted: active?.scope ?? null,
    checkedAt: Date.now(),
  } satisfies Connection
}

function service(owner: number, broker?: Broker, pin?: string) {
  const chats = new Conversations()
  const inspect = inspector(owner, broker, pin)
  async function dashboardBoundary(req: PayloadRequest, principal: Principal) {
    const grant = await status(req, principal, 'dashboard')
    if (!grant || grant.destination !== principal.destination) return refuse()
    return chats.boundary(principal)
  }
  async function answer(
    req: PayloadRequest,
    actor: Principal,
    { confirm, ...admission }: Admission & { confirm?: string },
    turn?: Extract<Control, { action: 'ask' | 'boundary' | 'reset' }>,
  ) {
    if (!broker) throw new ConversationError('access')
    const boundary = admission.turn ? chats.boundary(actor).boundary : undefined
    const guard = chats.guardDashboardAsk(turn)
    const live = await inspect(admission)
    const identity = digest(live)
    const principal = {
      ...actor,
      destination: live.binding,
      session: digest([actor.session, live.instance]),
      verify: async () => {
        if (digest(await inspect(admission)) !== identity) refuse()
        await actor.verify()
      },
    }
    const multipart = admission.environment === 'telegram' && live.multipart
    if (confirm) {
      if (!multipart) return refuse()
      return chats.confirm(req, principal, identity, confirm)
    }
    if (turn?.action === 'boundary') return dashboardBoundary(req, principal)
    guard?.(principal)
    return chats.answer(
      req,
      principal,
      {
        boundary,
        ...(turn ?? telegramInput(live)),
        deliveryIdentity: multipart ? identity : undefined,
        sourceLinks: multipart && live.sourceLinks,
      },
      inferenceFor(broker, admission, live),
    )
  }

  async function manage(req: PayloadRequest, input: Control) {
    if (!Number.isSafeInteger(owner) || owner <= 0) {
      if (input.action !== 'status') return refuse()
      return environment.options.map((host) => ({
        environment: host,
        available: false,
        granted: null,
        checkedAt: Date.now(),
      }))
    }
    const actor = dashboard(req, owner)
    if (input.action === 'source')
      return chats.source(req, input.key, sourcePrincipal(actor, inspect, pin))
    if (input.action === 'ask' || input.action === 'reset' || input.action === 'boundary')
      return answer(req, actor, { environment: 'dashboard' }, input)
    if (input.action !== 'status') {
      const host = input.environment
      chats.clear(host)
      const choice =
        input.action === 'grant'
          ? { scope: input.scope, destination: (await inspect({ environment: host })).binding }
          : undefined
      await setTrust(req, actor, host, choice)
      chats.clear(host)
    }
    return [
      await connection(inspect, req, actor, 'dashboard'),
      await connection(inspect, req, actor, 'telegram'),
    ]
  }

  return { answer: observed('telegram', answer), manage: observed('dashboard', manage) }
}
export function conversationEndpoints(owner: number, broker?: Broker, pin?: string) {
  const { answer, manage } = service(owner, broker, pin)
  const telegram = telegramRoute(owner, pin, answer)
  return [
    { path: conversationPath, method: 'post', handler: ownerRequest(control, manage, closed) },
    { path: conversationPath + '/telegram', method: 'post', handler: telegram },
  ] satisfies Endpoint[]
}
