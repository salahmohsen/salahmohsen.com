import type { Payload } from 'payload'
import { chatChannel } from '../src/modules/archive/collections/access/invitation.js'
import type { hermesReader } from '../src/modules/archive/server/hermes-reader.js'

export function syntheticTelegram(
  payload: Payload,
  ownerId: number,
  agentId: number,
  reader: Parameters<typeof hermesReader>[0]['reader'],
) {
  const telegramId = '747474'
  const profile = 'synthetic'
  const session_key = 'test-key'
  const session_id = 'test-session'
  const message_id = '42'
  const platform_update_id = 97
  const admission = Symbol()
  const platform = 'telegram'
  const pin = {
    ownerId,
    agentId,
    telegramId,
    profile,
    session_key,
    session_id,
    message_id,
    platform_update_id,
    admission,
  }
  const source = {
    platform,
    profile,
    user_id: telegramId,
    chat_id: telegramId,
    chat_type: 'dm',
    thread_id: null,
    scope_id: null,
    parent_chat_id: null,
    detached_route: null,
    is_bot: false,
    shared_session: false,
    delivered_via_upstream_relay: false,
  }
  const current = {
    admission,
    platform,
    session_id,
    session_key,
    cron: false,
    delegated: false,
    source,
    event: {
      source,
      user_id: telegramId,
      message_id,
      platform_update_id,
      internal: false,
      allow_gateway_control: true,
    },
    bound: {
      ACTOR_ID: telegramId,
      CHAT_ID: telegramId,
      PLATFORM: platform,
      PROFILE: profile,
      KEY: session_key,
      ID: session_id,
      CHAT_TYPE: 'dm',
      THREAD_ID: '',
      PARENT_CHAT_ID: '',
      SCOPE_ID: '',
    },
  }
  const host: Parameters<typeof hermesReader>[0] = {
    owner: chatChannel(payload, ownerId, telegramId),
    reader,
    currentAdmission: () => current,
  }
  return {
    current,
    host,
    pin,
  }
}
