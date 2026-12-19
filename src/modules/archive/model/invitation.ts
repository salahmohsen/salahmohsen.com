import { z } from 'zod'

export const invitationPath = '/archive/invitation'
const id = z.int().positive()
export const mode = z.enum(['read', 'discover'])
const entries = z.array(id).min(1).max(500)
const binding = { agentId: id, binding: z.uuid() }
export const category = z.enum(['claims', 'connections', 'discoveries', 'sources'])
export const request = z.union([
  z.strictObject({
    action: z.literal('prepare'),
    ...binding,
    mode,
    entryIds: entries,
    knowledge: z.array(category).max(category.options.length).default([]),
  }),
  z.strictObject({
    action: z.enum(['begin', 'status', 'cancel']),
    ...binding,
    operation: z.uuid(),
  }),
  z.strictObject({
    action: z.literal('invite'),
    agentId: id,
    mode,
    entryIds: entries,
  }),
  z.strictObject({ action: z.literal('revoke'), agentId: id }),
])
export const destination = z.strictObject({
  ownerId: id,
  chat: z.string().regex(/^[1-9]\d{0,19}$/),
  review: z.uuid(),
})
const target = { review: destination.shape.review, agentId: id }
export const chatDecision = z.union([
  z.strictObject({ action: z.literal('chats') }),
  z.strictObject({ action: z.literal('withdraw'), ...target }),
  z.strictObject({ action: z.literal('approve'), ...target, allowSuggestion: z.boolean() }),
])
export type ChatDecision = z.infer<typeof chatDecision>
export type ChatInvitation = {
  agentId: number
  review: string
  chat: string
  entryIds: number[]
  mode: z.infer<typeof mode>
  expires: number
  status: 'pending' | 'active' | 'ended'
}
