import type { Payload } from 'payload'
import { z } from 'zod'
import { chatChannel } from '../collections/mcp/invitation'
import { destination as chatDestination } from '../model/invitation'
import { PartnerRelay } from './partner-relay'

const key = z.string().trim().min(1)
const pin = z.strictObject({
  ownerId: z.int().positive(),
  agentId: z.int().positive(),
  telegramId: chatDestination.shape.chat,
  profile: key,
  session_key: key,
  session_id: key,
  message_id: key,
  platform_update_id: z.int().nonnegative(),
  admission: z.symbol(),
})

type Host = {
  payload: Payload
  reader: ConstructorParameters<typeof PartnerRelay>[0]['reader']
  currentAdmission: () => unknown
}

function verification(expected: z.infer<typeof pin>) {
  const owner = z.literal(expected.telegramId)
  const platform = z.literal('telegram')
  const session = z.literal(expected.session_id)
  const sessionKey = z.literal(expected.session_key)
  const profile = z.literal(expected.profile)
  const message = z.literal(expected.message_id)
  const source = z.strictObject({
    platform,
    profile,
    user_id: owner,
    chat_id: owner,
    chat_type: z.literal('dm'),
    thread_id: z.null(),
    scope_id: z.null(),
    parent_chat_id: z.null(),
    detached_route: z.null(),
    is_bot: z.literal(false),
    shared_session: z.literal(false),
    delivered_via_upstream_relay: z.literal(false),
  })
  return z.strictObject({
    admission: z.symbol().refine((value) => value === expected.admission),
    platform,
    session_id: session,
    session_key: sessionKey,
    source,
    event: z.strictObject({
      source,
      user_id: owner,
      message_id: message,
      platform_update_id: z.literal(expected.platform_update_id),
      internal: z.literal(false),
      allow_gateway_control: z.literal(true),
    }),
    bound: z.strictObject({
      ACTOR_ID: owner,
      CHAT_ID: owner,
      PLATFORM: platform,
      PROFILE: profile,
      KEY: sessionKey,
      ID: session,
      CHAT_TYPE: z.literal('dm'),
      THREAD_ID: z.literal(''),
      PARENT_CHAT_ID: z.literal(''),
      SCOPE_ID: z.literal(''),
    }),
    cron: z.literal(false),
    delegated: z.literal(false),
  })
}

/** Trusted ingress only. The isolated conversation receives only the returned relay's reader. */
export function hermesReader(
  host: Host,
  destination: z.input<typeof pin>,
  entryIds: number[],
  mode: 'read' | 'discover',
) {
  const result = pin.safeParse(destination)
  if (!result.success) throw new Error('unverified_chat')
  const target = result.data
  const verify = verification(target)
  const { currentAdmission, reader, payload } = host
  return new PartnerRelay(
    {
      agentId: target.agentId,
      dashboard: true,
      verifiedChat: () =>
        verify.safeParse(currentAdmission()).success ? target.admission : undefined,
      owner: chatChannel(payload, target.ownerId, target.telegramId),
      reader,
    },
    { entryIds, mode, knowledge: [] },
  )
}
