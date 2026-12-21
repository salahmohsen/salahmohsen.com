import { z } from 'zod'
import { languages } from './archive-options'

export const capturePath = '/archive/capture'
const id = z.int().positive()
const date = z.iso.date().optional()
const writing = z.strictObject({
  body: z.string().refine((text) => text.trim().length > 0),
  title: z.string().trim(),
  language: z.enum(languages),
  writtenAt: z.union([z.literal('now'), z.iso.date()]).nullish(),
})
export const captureRequest = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('write'),
    date,
    writing,
    kind: z.enum(['diary', 'reflection', 'note', 'dream', 'poem']),
  }),
  z.strictObject({ action: z.literal('log'), date, source: id, writing: writing.optional() }),
  z.strictObject({ action: z.literal('reflect'), date, encounter: id, writing }),
  z.strictObject({ action: z.literal('about'), date, source: id, writing }),
])
export type Capture = z.infer<typeof captureRequest>
export type Receipt = { entry?: number; encounter?: number }
