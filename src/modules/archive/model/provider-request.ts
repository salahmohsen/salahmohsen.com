import { z } from 'zod'

export const volumeId = z.string().regex(/^[a-zA-Z0-9_-]+$/)
const query = z.string().trim().min(1).max(240)
const type = z.enum(['book', 'series', 'film'])
const apply = z.boolean().default(false)

export const providerPath = '/archive/providers'
export const providerRequest = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('local'), query, type }),
  z.strictObject({ action: z.literal('branding'), type }),
  z.strictObject({ action: z.literal('external'), query, type }),
  z.strictObject({
    action: z.literal('select'),
    type,
    id: volumeId,
    target: z.union([z.literal('new'), z.int().positive()]).optional(),
    apply,
  }),
  z.strictObject({ action: z.literal('begin') }),
  z.strictObject({ action: z.literal('poll') }),
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('disconnect') }),
  z.strictObject({ action: z.literal('books'), enabled: z.boolean().optional() }),
  z.strictObject({
    action: z.literal('sync'),
    approval: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    full: z.boolean().default(false),
    apply,
  }),
])

export type ProviderRequest = z.input<typeof providerRequest>
export type ProviderAction = z.output<typeof providerRequest>
type Counts = { created: number; updated: number; unchanged: number }
export type ProviderReport = {
  sources: Counts
  encounters: Counts
  missing: number[]
  review: {
    reason: string
    candidates: number[]
    identifiers: Record<string, string | null | undefined>
    key?: string
  }[]
  sourceIds: number[]
}
