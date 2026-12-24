import { z } from 'zod'
import { question, type Mode } from '../../model/conversation'
import type { Principal, trustedRead } from '../access/trust'
import { dashboardLimits } from './citations'
import { inference, maxExchanges, type Message } from './dialogue'
import { turnTime } from './time'

type Origin = Pick<Principal, 'owner' | 'environment'> & {
  mode: Mode
  boundary: string
  version: string
}
type Current = Origin & {
  scope: Awaited<ReturnType<typeof trustedRead>>['scope']
  continuation: string
  expires: number
}
type Exchange = Origin & { id: string; question: string; answer: string }
type History = {
  continuation: string
  exchanges: readonly (Exchange | null)[]
}

const id = z.uuid()
const answer = z.string().max(dashboardLimits.answer).trim().min(1)
const request = z.strictObject({
  boundary: id,
  continuation: id,
  question,
  ids: z.array(id).min(1).max(maxExchanges).optional(),
})

function belongsTo(current: Current, pair: Exchange) {
  return (
    pair.environment === 'dashboard' &&
    pair.mode === 'new' &&
    pair.owner === current.owner &&
    pair.boundary === current.boundary &&
    pair.version === current.version
  )
}

function eligible(current: Current, history: History) {
  const pairs = new Map<string, Exchange>()
  for (const pair of history.exchanges) {
    if (!pair || !belongsTo(current, pair) || pairs.has(pair.id) || !id.safeParse(pair.id).success)
      return
    const input = question.safeParse(pair.question)
    if (!input.success || input.data !== pair.question || !answer.safeParse(pair.answer).success)
      return
    pairs.set(pair.id, pair)
  }
  return pairs
}

const refused = { kind: 'refused' } as const

/**
 * Pure dashboard policy after a fresh trusted read. Only the request may come from the client.
 * The server must bind one ordered history to the current continuation, rotating it on
 * changes. A withdrawn exchange leaves a gap (null) invalidating the entire dependent run.
 * Selection grants no access. Recheck before use and throughout the turn as for a follow-up.
 */
export function selectResume(current: Current | null, history: History, input: unknown) {
  if (
    !current ||
    current.environment !== 'dashboard' ||
    current.mode !== 'new' ||
    !(current.expires > Date.now())
  )
    return refused
  const turn = request.safeParse(input)
  if (
    !turn.success ||
    turn.data.boundary !== current.boundary ||
    turn.data.continuation !== current.continuation ||
    history.continuation !== current.continuation
  )
    return refused

  const pairs = eligible(current, history)
  if (!pairs?.size) return refused
  const result = select(current, pairs, turn.data)
  return Date.now() < current.expires ? result : refused
}

function select(current: Current, pairs: Map<string, Exchange>, turn: z.infer<typeof request>) {
  if (!turn.ids && pairs.size > 1) return { kind: 'choice', ids: [...pairs.keys()] } as const
  const ids = new Set(turn.ids ?? pairs.keys())
  if (turn.ids && ids.size !== turn.ids.length) return refused
  const messages: Message[] = []
  for (const [id, pair] of pairs) {
    if (ids.has(id))
      messages.push({ role: 'user', text: pair.question }, { role: 'assistant', text: pair.answer })
  }
  if (messages.length !== ids.size * 2) return refused
  inference(
    [...messages, { role: 'user', text: turn.question }],
    [],
    current.scope,
    turnTime(Date.now()),
  )
  return { kind: turn.ids ? 'explicit' : 'automatic', messages } as const
}
