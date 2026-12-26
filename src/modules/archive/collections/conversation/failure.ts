import { z } from 'zod'
import type { Environment } from '../../model/conversation'
import { ConversationError, conversationReasons } from '../error'

const rejection = z.enum([
  ...conversationReasons,
  'claim_url',
  'claim_markup',
  'claim_reserved_locator',
  'claim_excerpt',
  'handle_unknown',
  'passage_changed',
  'anchor_missing',
  'anchor_nonunique',
  'claim_limit',
  'claim_source_limit',
  'source_pair_limit',
  'json_parse',
  'draft_schema',
  'identity_recheck',
  'broker_inspect',
  'provider_abort',
  'provider_error',
  'tool_input',
])

class Withheld extends Error {
  constructor(readonly reason: z.infer<typeof rejection>) {
    super('Unverified citation')
  }
}

export function withhold(reason: z.infer<typeof rejection>): never {
  throw new Withheld(reason)
}

function interrupted(error: unknown) {
  if (!(error instanceof Error)) return false
  if (error instanceof Withheld) return error.reason === 'broker_inspect'
  if ('code' in error && error.code === '57014') return true
  return error.name === 'AbortError' || error.name === 'TimeoutError'
}

export function pollInterrupted(signal: AbortSignal, error: unknown) {
  if (!signal.aborted) return false
  return (
    error === signal.reason ||
    interrupted(error) ||
    (error instanceof Error && interrupted(error.cause))
  )
}

export function providerFailure(error: unknown): never {
  if (error instanceof ConversationError) throw error
  if (error instanceof Error && error.name === 'AbortError') return withhold('provider_abort')
  return withhold('provider_error')
}

function reasonFor(error: unknown) {
  if (error instanceof Withheld || error instanceof ConversationError)
    return rejection.safeParse(error.reason).data ?? 'unknown'
  if (error instanceof Error && error.name === 'AbortError') return 'turn_abort'
  if (error instanceof z.ZodError) return 'invalid_input'
  return 'unknown'
}

export function observed<Args extends unknown[], T>(
  channel: Environment,
  execute: (...args: Args) => Promise<T>,
) {
  return async (...args: Args) => {
    const start = performance.now()
    try {
      return await execute(...args)
    } catch (error) {
      const durationMs = Math.round(performance.now() - start)
      console.warn(
        `[archive-conversation] unavailable reason=${reasonFor(error)} channel=${channel} durationMs=${durationMs}`,
      )
      throw error
    }
  }
}
