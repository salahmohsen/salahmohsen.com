import { enrichWideEvent } from '@/core/server/evlog'
import type { Endpoint } from 'payload'
import { destination, request } from '../../model/invitation'
import { denied, reply, trustedReader } from '../owner-request'
import { chatChannel } from './invitation'

const telegramRequest = destination.omit({ review: true }).extend({ command: request })

export const telegramEndpoint = (pin: string | undefined) =>
  ({
    path: '/archive/telegram',
    method: 'post',
    handler: async (req) => {
      enrichWideEvent({ archive: { route: 'telegram' } })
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
        enrichWideEvent({ archive: { action: command.action } })
        const result = await chatChannel(req.payload, ownerId, chat)(command)
        enrichWideEvent({ archive: { outcome: 'ok' } })
        return result
      } catch {
        enrichWideEvent({ archive: { outcome: 'conflict' } })
        return reply({ error: 'Unavailable' }, 409)
      }
    },
  }) satisfies Endpoint
