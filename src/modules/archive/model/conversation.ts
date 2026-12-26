import { z } from 'zod'
import { webGrant, type WebGrant, type WebCheck } from './web-access'

export const conversationPath = '/archive/conversation'
export const environment = z.enum(['dashboard', 'telegram'])
export type Environment = z.infer<typeof environment>
export const mode = z.enum(['new', 'incognito'])
export type Mode = z.infer<typeof mode>
export const idleWindow = 10 * 60 * 1000
export const command = (text: string) =>
  text
    .normalize('NFKC')
    .replaceAll(/\p{Cf}/gu, '')
    .trimStart()
    .startsWith('/')
export const promptLimit = 24000
export const dashboardReplyLimit = 12000
export const citationLimits = { claims: 40, perClaim: 16, pairs: 80, entries: 16 } as const
export const question = z
  .string()
  .refine((value) => value.length <= promptLimit)
  .trim()
  .min(1)
  .refine((text) => !command(text))
export const scope = z.enum(['writing', 'with-diaries'])
export const visibleTurns = 4
export const evidence = z.strictObject({
  intro: z.string(),
  locale: z.enum(['ar', 'en']),
  sources: z
    .array(z.strictObject({ key: z.uuid(), label: z.string(), detail: z.string() }))
    .min(1)
    .max(citationLimits.entries),
})
export type PassageRange = { start: number; end: number }
export type CitedOriginal = {
  title: string
  body: string
  ranges: PassageRange[]
  remaining: number
}

export const turnControl = z.strictObject({
  action: z.enum(['poll', 'cancel']),
  turnId: z.uuid(),
})
export const control = z.discriminatedUnion('action', [
  turnControl,
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('checkWeb') }),
  z.strictObject({
    action: z.literal('web'),
    environment,
    feature: webGrant.keyof(),
    enabled: z.boolean(),
  }),
  z.strictObject({ action: z.literal('grant'), environment, scope }),
  z.strictObject({ action: z.literal('disconnect'), environment }),
  z.strictObject({ action: z.literal('source'), key: z.uuid() }),
  z.strictObject({ action: z.literal('boundary') }),
  z.strictObject({ action: z.literal('reset'), mode, boundary: z.uuid() }),
  z.strictObject({
    action: z.literal('ask'),
    question,
    continuation: z.uuid().optional(),
    boundary: z.uuid().optional(),
  }),
])
export type Control = z.infer<typeof control>
export type Connection = {
  environment: Environment
  available: boolean
  granted: z.infer<typeof scope> | null
  checkedAt: number
  web?: WebGrant
  configured: boolean
  lastCheck?: WebCheck
}
export type Answer = { answer: string; continuation: string; evidence?: z.infer<typeof evidence> }
