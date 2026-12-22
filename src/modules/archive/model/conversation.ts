import { z } from 'zod'

export const conversationPath = '/archive/conversation'
export const environment = z.enum(['dashboard', 'telegram'])
export type Environment = z.infer<typeof environment>
export const question = z.string().trim().min(1).max(3000)
export const scope = z.enum(['writing', 'with-diaries'])
export const visibleTurns = 4
export const evidence = z.strictObject({
  intro: z.string(),
  locale: z.enum(['ar', 'en']),
  sources: z
    .array(z.strictObject({ key: z.uuid(), label: z.string(), detail: z.string() }))
    .min(1)
    .max(11),
})
export type PassageRange = { start: number; end: number }
export type CitedOriginal = {
  title: string
  body: string
  ranges: PassageRange[]
  remaining: number
}

export const control = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('grant'), environment, scope }),
  z.strictObject({ action: z.literal('disconnect'), environment }),
  z.strictObject({ action: z.literal('source'), key: z.uuid() }),
  z.strictObject({ action: z.literal('ask'), question, continuation: z.uuid().optional() }),
])
export type Control = z.infer<typeof control>
export type Connection = {
  environment: Environment
  available: boolean
  granted: z.infer<typeof scope> | null
  checkedAt: number
}
export type Answer = { answer: string; continuation: string; evidence?: z.infer<typeof evidence> }
