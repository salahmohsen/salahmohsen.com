import type { Environment } from '../../model/conversation'
import type { Context, formatReply } from './turn'
export const retention = 60000

export type Pending = {
  controller: AbortController
  id: string
  identity: string
  result?: { context: Context; reply: ReturnType<typeof formatReply> }
  failure?: string
  admission?: string
}
export type Session = {
  host: Environment
  boundary: string
  context?: Context
  pending?: Pending
  timer?: NodeJS.Timeout
  expires: number
}
