import { ENV } from 'varlock/env'
import { z } from 'zod'
import { category, destination, mode, type request } from '../../model/invitation'
import { digest } from '../knowledge/engine'
import { manifest, unavailable } from './originals'

const id = z.int().positive()
export const invitation = z.strictObject({
  run: z.uuid(),
  handoff: z
    .strictObject({
      operation: z.uuid(),
      proof: z.string(),
      pending: z.boolean(),
      destination: destination.optional(),
      knowledge: z.array(category),
    })
    .optional(),
  mode,
  expires: z.int(),
  remaining: z.int(),
  dependencies: manifest,
  windows: z.array(z.strictObject({ entryId: id, start: z.int(), end: z.int() })),
})

export const chatModeAllowed = (value: z.infer<typeof mode>) =>
  value === 'read' || ENV.NODE_ENV === 'test' || ENV.NODE_ENV === 'development'

export function boundGrant(
  value: unknown,
  input: Extract<z.output<typeof request>, { operation: string }>,
  target?: Omit<z.infer<typeof destination>, 'review'>,
) {
  const grant = invitation.parse(value)
  const handoff = grant.handoff
  if (
    !handoff ||
    handoff.destination?.chat !== target?.chat ||
    handoff.destination?.ownerId !== target?.ownerId ||
    handoff.operation !== input.operation ||
    handoff.proof !== digest(input.binding)
  )
    return unavailable()
  return { grant, handoff }
}
