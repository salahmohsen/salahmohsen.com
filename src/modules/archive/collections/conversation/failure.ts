import { enrichWideEvent, withWideEvent } from '@/core/server/evlog'
import { z } from 'zod'
import type { Environment } from '../../model/conversation'
import { ConversationError, conversationReasons } from '../error'

const fixable = [
  'claim_url',
  'claim_markup',
  'claim_reserved_locator',
  'claim_excerpt',
  'handle_unknown',
  'anchor_missing',
  'anchor_nonunique',
  'claim_limit',
  'claim_source_limit',
  'source_pair_limit',
  'json_parse',
  'draft_schema',
] as const
export const repairableReasons = [...fixable, 'length'] as const
export type RepairableReason = (typeof repairableReasons)[number]
const repairableWithheld = z.enum(fixable)

const rejection = z.enum([
  ...conversationReasons,
  ...fixable,
  'passage_changed',
  'identity_recheck',
  'broker_inspect',
  'provider_abort',
  'provider_error',
  'tool_input',
])

const brokerErrorCodes = new Set<string>([
  'request_too_large',
  'bad_frame',
  'inspect_timeout',
  'session_changed',
  'upstream_auth',
  'upstream_http_429',
  'upstream_http_5xx',
  'upstream_http_4xx',
  'upstream_network',
  'upstream_timeout',
  'stream_line_too_large',
  'stream_bytes_too_large',
  'stream_incomplete',
  'stream_parse',
  'multi_decision',
  'disallowed_tool',
  'empty_decision',
  'bad_tool_args',
  'bad_response_shape',
  'encode_error',
  'unexpected',
])
const siteErrorCodes = new Set<string>([
  'broker_socket',
  'broker_timeout',
  'broker_http_unknown',
  'broker_response_too_large',
  'broker_bad_json',
  'decision_schema',
  'unknown',
])
const citationFailures = {
  json_parse: 'json_parse',
  draft_schema: 'draft_schema',
  external_unavailable: 'draft_schema',
  too_many_originals: 'draft_schema',
  locator_reserved_name: 'claim_reserved_locator',
  locator_explicit_ref: 'claim_reserved_locator',
  locator_colon_label: 'claim_reserved_locator',
  url_scheme: 'claim_url',
  url_domain: 'claim_url',
  markup_syntax: 'claim_markup',
  markup_quote: 'claim_markup',
  markup_bidi: 'claim_markup',
  markup_script: 'claim_markup',
  markup_colon_spacing: 'claim_markup',
  markup_chars: 'claim_markup',
  handle_schema: 'handle_unknown',
  handle_not_opened: 'handle_unknown',
  passage_changed: 'passage_changed',
  anchor_schema: 'anchor_missing',
  anchor_not_found: 'anchor_missing',
  anchor_not_unique: 'anchor_nonunique',
  source_copied: 'claim_excerpt',
  external_copied: 'claim_excerpt',
  too_many_claims: 'claim_limit',
  too_many_claim_sources: 'claim_source_limit',
  too_many_source_pairs: 'source_pair_limit',
} as const
const citationDetailCodes = new Set([
  ...Object.keys(citationFailures),
  'draft_length',
  'rendered_length',
])
const brokerHttpPattern = /^broker_http_[1-5]\d{2}$/u

export function brokerErrorCode(raw: unknown) {
  return typeof raw === 'string' && brokerErrorCodes.has(raw) ? raw : undefined
}

function safeDetail(detail?: string) {
  return typeof detail === 'string' &&
    (brokerErrorCodes.has(detail) ||
      siteErrorCodes.has(detail) ||
      citationDetailCodes.has(detail) ||
      brokerHttpPattern.test(detail))
    ? detail
    : 'unknown'
}

export class BrokerError extends Error {
  readonly detail: string

  constructor(detail: string) {
    const safe = safeDetail(detail)
    super(safe)
    this.name = 'BrokerError'
    this.detail = safe
  }
}

type Metadata = { detail?: string; step?: number }

class Withheld extends Error {
  readonly detail?: string
  readonly step?: number

  constructor(
    readonly reason: z.infer<typeof rejection>,
    meta?: Metadata,
  ) {
    super('Unverified citation')
    if (meta?.detail !== undefined) this.detail = safeDetail(meta.detail)
    if (typeof meta?.step === 'number' && Number.isSafeInteger(meta.step) && meta.step > 0)
      this.step = meta.step
  }
}

export function withhold(reason: z.infer<typeof rejection>, meta?: Metadata): never {
  throw new Withheld(reason, meta)
}

export function rejectCitation(detail: keyof typeof citationFailures) {
  return withhold(citationFailures[detail], { detail })
}

export function rejectDraft(issues: z.ZodError['issues']) {
  for (const issue of issues) {
    const field = issue.path.at(-1)
    if (field === 'anchor') return rejectCitation('anchor_schema')
    if (field === 'handle') return rejectCitation('handle_schema')
    if (issue.code === 'too_big')
      return rejectCitation(field === 'claims' ? 'too_many_claims' : 'too_many_claim_sources')
  }
  return rejectCitation('draft_schema')
}

export function bounded(text: string, limit: number, detail: 'draft_length' | 'rendered_length') {
  if (text.length > limit) throw new ConversationError('length', detail)
  return text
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

function providerDetail(error: unknown) {
  if (error instanceof BrokerError) return error.detail
  if (error instanceof z.ZodError) return 'decision_schema'
  if (error instanceof Error && error.name === 'TimeoutError') return 'broker_timeout'
  return 'unknown'
}

export function providerFailure(error: unknown, step?: number): never {
  if (error instanceof ConversationError) throw error
  if (error instanceof Error && error.name === 'AbortError') {
    if (error.cause instanceof Error && error.cause.name === 'TimeoutError')
      return withhold('provider_error', { detail: 'broker_timeout', step })
    return withhold('provider_abort', { step })
  }
  return withhold('provider_error', { detail: providerDetail(error), step })
}

function reasonFor(error: unknown) {
  if (error instanceof Withheld || error instanceof ConversationError)
    return rejection.safeParse(error.reason).data ?? 'unknown'
  if (error instanceof Error && error.name === 'AbortError') return 'turn_abort'
  if (error instanceof z.ZodError) return 'invalid_input'
  return 'unknown'
}

function failureDetail(error: unknown) {
  if (error instanceof Withheld || error instanceof ConversationError) {
    if (error.detail !== undefined) return { detail: safeDetail(error.detail) }
  }
  return {}
}

export function repairableFailure(error: unknown) {
  if (error instanceof ConversationError && error.reason === 'length')
    return { reason: error.reason, ...failureDetail(error) } as const
  if (!(error instanceof Withheld)) return
  const reason = repairableWithheld.safeParse(error.reason).data
  if (reason) return { reason, ...failureDetail(error) }
}

function failureFields(error: unknown) {
  return {
    reason: reasonFor(error),
    ...failureDetail(error),
    ...(error instanceof Withheld && error.step !== undefined ? { step: error.step } : {}),
  }
}

export function observed<Args extends unknown[], T>(
  channel: Environment,
  execute: (...args: Args) => Promise<T>,
) {
  return (...args: Args) =>
    withWideEvent(
      'archive.turn',
      { channel, steps: 0, repairAttempts: 0, repairReasons: [] },
      async (event) => {
        try {
          const result = await execute(...args)
          event.set({ outcome: 'ok' })
          return result
        } catch (error) {
          event.setLevel('warn')
          event.set({ outcome: 'unavailable', ...failureFields(error) })
          throw error
        }
      },
      { collectors: ['webActions'] },
    )
}

export function observeRequest<Args extends unknown[], T>(
  channel: Environment,
  execute: (...args: Args) => Promise<T>,
) {
  return async (...args: Args) => {
    try {
      const result = await execute(...args)
      const status = result instanceof Response ? result.status : 200
      const outcome = status === 202 ? 'accepted' : status >= 400 ? 'unavailable' : 'ok'
      enrichWideEvent({ archive: { outcome } })
      return result
    } catch (error) {
      enrichWideEvent({
        archive: {
          route: 'conversation',
          channel,
          outcome: 'unavailable',
          ...failureFields(error),
        },
      })
      throw error
    }
  }
}
