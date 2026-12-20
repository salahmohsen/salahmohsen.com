import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { Payload } from 'payload'
import { z } from 'zod'

const text = z.string().min(1)
const seconds = z.int().positive()
const device = z.object({
  device_code: text,
  user_code: text,
  verification_url: z.url({ protocol: /^https$/, hostname: /^(?:app\.)?trakt\.tv$/ }),
  interval: seconds,
  expires_in: seconds,
})
const tokens = z.object({
  access_token: text,
  refresh_token: text,
  created_at: seconds,
  expires_in: seconds,
})
const session = z.discriminatedUnion('state', [
  tokens.extend({ state: z.literal('authorized') }),
  device.extend({ state: z.literal('pending'), expiresAt: z.number(), nextPoll: z.number() }),
  z.object({ state: z.literal('disconnected') }),
])
const slot = 'archive:trakt:session'
type Session = z.infer<typeof session>

export const credentialStore = (payload: Payload, storageKey: string, clientId: string) => {
  const key = Buffer.from(
    z
      .string()
      .regex(/^[0-9a-f]{64}$/i)
      .parse(storageKey),
    'hex',
  )
  const aad = Buffer.from(slot + clientId)
  return {
    async load() {
      const stored = await payload.kv.get<string>(slot)
      if (!stored) return { state: 'disconnected' } as const
      const data = Buffer.from(stored, 'base64')
      const cipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12))
      cipher.setAAD(aad)
      cipher.setAuthTag(data.subarray(12, 28))
      const json = Buffer.concat([cipher.update(data.subarray(28)), cipher.final()])
      return session.parse(JSON.parse(json.toString()))
    },
    async save(value: Session) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(aad)
      const ciphertext = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()])
      await payload.kv.set(
        slot,
        Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString('base64'),
      )
    },
  }
}

const post = (path: string, body: Record<string, string>) =>
  fetch('https://auth.trakt.tv/oauth/' + path, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

/** Caller holds the Trakt lock. KV writes intentionally commit independently of media changes. */
export const authorization = (
  payload: Payload,
  client_id: string,
  storageKey: string,
  redirect_uri: string,
) => {
  const store = credentialStore(payload, storageKey, client_id)
  const saveTokens = async (response: Response) => {
    if (response.status !== 200) throw new Error('Authorization failed')
    const pair = tokens.parse(await response.json())
    await store.save({ ...pair, state: 'authorized' })
    return pair.access_token
  }
  return {
    disconnect: () => payload.kv.delete(slot),
    async status() {
      const session = await store.load()
      return session.state === 'pending' && Date.now() >= session.expiresAt
        ? 'expired'
        : session.state
    },
    async begin() {
      const response = await post('device/code', { client_id })
      if (!response.ok) throw new Error('Device request failed')
      const pending = device.parse(await response.json())
      const expiresAt = Date.now() + pending.expires_in * 1000
      await store.save({
        ...pending,
        state: 'pending',
        expiresAt,
        nextPoll: Date.now() + pending.interval * 1000,
      })
      return {
        userCode: pending.user_code,
        verificationUrl: pending.verification_url,
        interval: pending.interval,
        expiresAt,
      }
    },
    async poll() {
      const state = await store.load()
      if (state.state !== 'pending') return { state: state.state }
      if (Date.now() >= state.expiresAt) {
        await store.save({ state: 'disconnected' })
        return { state: 'expired' }
      }
      if (Date.now() < state.nextPoll) return { state: 'pending', nextPoll: state.nextPoll }
      const response = await post('device/token', { code: state.device_code, client_id })
      if (response.status === 400 || response.status === 429) {
        const interval = state.interval + (response.status === 429 ? 5 : 0)
        const nextPoll = Date.now() + interval * 1000
        await store.save({ ...state, nextPoll, interval })
        return { state: 'pending', nextPoll }
      }
      if ([404, 409, 410, 418].includes(response.status)) {
        await store.save({ state: 'disconnected' })
        return { state: 'denied-or-expired' }
      }
      await saveTokens(response)
      return { state: 'authorized' }
    },
    async access() {
      const state = await store.load()
      if (state.state !== 'authorized') throw new Error('Authorization required')
      if (Date.now() < (state.created_at + state.expires_in - 300) * 1000) return state.access_token
      await store.save({ state: 'disconnected' })
      return saveTokens(
        await post('token', {
          client_id,
          redirect_uri,
          grant_type: 'refresh_token',
          refresh_token: state.refresh_token,
        }),
      )
    },
  }
}
