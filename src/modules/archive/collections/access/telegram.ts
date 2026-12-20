import type { Endpoint, PayloadRequest } from 'payload'
import { destination, request } from '../../model/invitation'
import { denied, reply } from '../owner-request'
import { chatChannel } from './invitation'

const telegramRequest = destination.omit({ review: true }).extend({ command: request })

function trustedReader(req: PayloadRequest, pin: string | undefined) {
  const user = req.user
  if (
    pin &&
    user?.collection === 'agents' &&
    user.scopedReader === true &&
    req.headers.get('authorization')?.startsWith('agents API-Key ') &&
    !req.headers.has('cookie') &&
    !req.headers.has('origin')
  )
    return user
  return undefined
}

export const telegramEndpoint = (pin: string | undefined) =>
  ({
    path: '/archive/telegram',
    method: 'post',
    handler: async (req) => {
      const user = trustedReader(req, pin)
      if (!user) return denied()
      const parsed = telegramRequest.safeParse(await req.json?.().catch(() => null))
      if (!parsed.success) return denied()
      const { ownerId, chat, command } = parsed.data
      if (
        [ownerId, user.id, chat].join(':') !== pin ||
        command.agentId !== user.id ||
        !('binding' in command) ||
        (command.action === 'prepare' && command.mode !== 'read')
      )
        return denied()
      try {
        return await chatChannel(req.payload, ownerId, chat)(command)
      } catch {
        return reply({ error: 'Unavailable' }, 409)
      }
    },
  }) satisfies Endpoint
