import { z } from 'zod'

export const webLimit = 2
export const webGrant = z.strictObject({ links: z.boolean(), search: z.boolean() })
export type WebGrant = z.infer<typeof webGrant>
export type WebFailure = 'credits_exhausted' | 'rate_limited' | 'unavailable' | 'blocked' | 'budget'
export function webStopped(result: WebResult) {
  return 'reason' in result &&
    (result.reason === 'credits_exhausted' || result.reason === 'rate_limited')
    ? result.reason
    : undefined
}
export type WebResult =
  | { reason: WebFailure | 'timeout' }
  | { content: string; creditsCost?: number }
export type WebAccessProvider = {
  checkHealth: () => Promise<'connected' | Exclude<WebFailure, 'blocked' | 'budget'>>
  turn: (
    question: string,
    grant: WebGrant,
    signal: AbortSignal,
  ) => {
    readPastedUrl?: (url: string) => Promise<WebResult>
    searchWeb?: (query: string) => Promise<WebResult>
  }
}
export type WebCheck = { at: number; status: Awaited<ReturnType<WebAccessProvider['checkHealth']>> }
