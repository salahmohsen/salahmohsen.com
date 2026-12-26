import { visibleTurns, type Mode, type Environment } from '../../model/conversation'
import { ConversationError } from '../error'
import { maxExchanges, type readReply, type Message } from './dialogue'
import type { Location } from './sources'

export type Context = {
  mode: Mode
  version: string
  deliveryIdentity?: string
  deliveryDeadline: number
  messages: Message[]
  locations: Location[][]
  continuation: string
  expires: number
}
export type Turn = ({ question: string } | { mode: Mode }) & {
  boundary?: string
  continuation?: string
  identity: string
  signal: AbortSignal
  admission?: string
  deliveryIdentity?: string
  sourceLinks?: boolean
}

export function telegramFailure(timeout: AbortSignal, error: unknown) {
  if (timeout.aborted) return 'timeout'
  return error instanceof ConversationError ? error.reason : 'Unavailable'
}

export function resume(turn: Turn, prior: Context | undefined, version: string) {
  if (!turn.continuation) return { mode: 'new' as const, messages: [], locations: [] }
  if (!prior || prior.version !== version || prior.expires <= Date.now())
    throw new ConversationError('restart')
  return {
    mode: prior.mode,
    messages: prior.messages.slice(-2 * maxExchanges),
    locations: prior.locations.slice(1 - visibleTurns),
  }
}

export function formatReply(
  released: Awaited<ReturnType<typeof readReply>>,
  mode: Mode,
  host: Environment,
  { sourceLinks, deliveryIdentity }: Turn,
) {
  const linked = mode !== 'incognito' && (host === 'dashboard' || sourceLinks)
  const answer = linked && sourceLinks && released.grouped ? released.grouped : released.answer
  if (host === 'telegram' && !deliveryIdentity && answer.length > 4096)
    throw new ConversationError('length')
  return {
    answer,
    evidence: linked ? released.evidence : undefined,
    ranges: linked ? (released.locations ?? []) : [],
  }
}
