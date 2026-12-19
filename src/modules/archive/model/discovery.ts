import { z } from 'zod'
import { stances } from './archive-options'

export const discoveryPath = '/archive/discoveries'
const identity = { id: z.int().positive(), revision: z.uuid() }
export const discoveryInput = z.union([
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({ action: z.literal('context'), entryId: z.int().positive() }),
  z.strictObject({ ...identity, action: z.enum(['keep', 'dismiss', 'restore']) }),
  z.strictObject({ ...identity, action: z.literal('delete'), confirmDelete: z.literal(true) }),
])
export type DiscoveryInput = z.infer<typeof discoveryInput>

const text = z.string().trim().min(1).max(1000)
export const interpretation = z.strictObject({
  title: text.max(160),
  reading: text,
  whyNow: text,
  alternative: text,
  question: text.max(300).regex(/[?؟]$/u),
  objection: text,
  gap: text,
  overturn: text,
  chronology: z.enum(['contrast', 'change']),
  model: text.max(100),
})
export const reference = z.strictObject({
  entryId: z.int().positive(),
  start: z.int().nonnegative(),
  end: z.int().positive(),
  role: z.enum(['support', 'counter']),
  stance: z.enum(stances),
})
export type Discovery = z.infer<typeof interpretation> & {
  id: number
  revision: string
  createdAt: string
  status: 'suggested' | 'kept' | 'dismissed'
  tentative: true
  stale: boolean
  evidence: Array<
    z.infer<typeof reference> & {
      title: string
      speaker: 'self'
      excerpt: string
      date: string | null
      occurredAt: string | null
      writtenAt: string | null
      datePrecision: string | null
      context: string
      contextStart: number
    }
  >
}
