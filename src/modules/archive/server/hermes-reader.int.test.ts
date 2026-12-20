import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { handleEndpoints } from 'payload'
import { expect, it } from 'vitest'
import { syntheticTelegram } from '../../../../test/hermes.test-utils'
import { invitationFixture } from '../../../../test/invitation.test-utils'
import { invitationPath, type ChatInvitation } from '../model/invitation'
import type { Discovery } from '../model/discovery'
import { hermesReader } from './hermes-reader'

const fixture = invitationFixture()
const { archive } = fixture
const origin = process.env.SERVER_URL ?? 'http://localhost'
function telegram(reader = archive.reader) {
  const { current, host, pin } = syntheticTelegram(
    archive.payload,
    fixture.userId,
    archive.agentId,
    reader,
  )
  return {
    current,
    host,
    request: (ids: number[], mode: 'read' | 'discover' = 'read') =>
      hermesReader(host, pin, ids, mode),
  }
}

function dashboard(body: object, source = origin, token = fixture.owner.slice(4)) {
  return handleEndpoints({
    config: archive.sanitized,
    request: new Request(origin + '/api' + invitationPath, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: source,
        cookie: archive.sanitized.cookiePrefix + '-token=' + token,
      },
      body: JSON.stringify(body),
    }),
  })
}

async function review() {
  const response = await dashboard({ action: 'chats' })
  expect(response.status).toBe(200)
  const items: ChatInvitation[] = await response.json()
  const item = items.find((row) => row.agentId === archive.agentId)!
  expect(item).toBeDefined()
  const fields = ['agentId', 'chat', 'entryIds', 'expires', 'mode', 'review', 'status']
  expect(Object.keys(item).sort()).toEqual(fields)
  return item
}

const approve = (item: ChatInvitation, allowSuggestion = false) =>
  dashboard({
    action: 'approve',
    agentId: item.agentId,
    review: item.review,
    allowSuggestion,
  })
const withdraw = (item: ChatInvitation) =>
  dashboard({
    action: 'withdraw',
    agentId: item.agentId,
    review: item.review,
  })

it('requires a current private Telegram admission and suppresses verifier errors', async () => {
  const { request, current, host } = telegram()
  const { source, event, bound } = current
  for (const invalid of [
    undefined,
    { ...current, admission: Symbol() },
    { ...current, admission: 'spoof' },
    { ...current, platform: 'desktop' },
    { ...current, platform: 't3' },
    { ...current, cron: true },
    { ...current, delegated: true },
    { ...current, session_id: 'other' },
    { ...current, session_key: '' },
    { ...current, bound: { ...bound, ACTOR_ID: 'other' } },
    { ...current, bound: { ...bound, ID: '' } },
    { ...current, event: { ...event, source: { ...source, chat_id: 'other' } } },
    ...[
      { internal: true },
      { user_id: 'other' },
      { message_id: '' },
      { platform_update_id: 98 },
      { allow_gateway_control: false },
    ].map((patch) => ({ ...current, event: { ...event, ...patch } })),
    ...[
      { chat_type: 'group' },
      { user_id: 'other' },
      { chat_id: 'other' },
      { profile: 'other' },
      { is_bot: true },
      { shared_session: true },
      { detached_route: 'x' },
      { delivered_via_upstream_relay: true },
      { scope_id: 'x' },
      { thread_id: 'x' },
      { parent_chat_id: 'x' },
    ].map((patch) => ({ ...current, source: { ...source, ...patch } })),
  ]) {
    host.currentAdmission = () => invalid
    expect(() => request([1])).toThrow(/^unverified_chat$/)
  }
  host.currentAdmission = () => {
    throw new Error('private verifier detail')
  }
  expect(() => request([1])).toThrow(/^unverified_chat$/)
})

it('limits decisions to the signed-in owner and exact request, without granting a reader any approval or write tools', async () => {
  const { id } = await archive.entry('A single invitation.')
  const { request, current } = telegram()
  const relay = request([id])
  await relay.prepare()
  await expect(request([id]).prepare()).rejects.toThrow('prepare_unknown')
  expect(await relay.start()).toBe('pending')
  expect(() => relay.reader.list()).toThrow('no_invitation')
  const item = await review()
  expect(item).toMatchObject({
    status: 'pending',
    chat: current.source.chat_id,
    entryIds: [id],
    mode: 'read',
  })
  const decision = {
    action: 'approve',
    agentId: item.agentId,
    review: item.review,
    allowSuggestion: false,
  }
  expect((await dashboard(decision, 'https://example.org')).status).toBe(403)
  expect((await dashboard(decision, origin, '')).status).toBe(403)
  expect((await fixture.invitation(decision)).status).toBe(409)
  expect(
    (await fixture.post(decision, invitationPath, 'agents API-Key ' + archive.agentKey)).status,
  ).toBe(403)
  expect((await dashboard({ ...decision, chat: current.source.chat_id })).status).toBe(400)
  expect((await approve({ ...item, review: randomUUID() })).status).toBe(409)
  expect((await approve(item, true)).status).toBe(409)
  expect((await approve(item)).status).toBe(200)
  expect((await approve(item)).status).toBe(409)
  expect(await relay.start()).toMatchObject({ entryIds: [id], mode: 'read' })
  expect(relay.reader.list().map((tool) => tool.name)).toEqual([
    'invited_scope',
    'search_originals',
    'reread_original',
    'close_invitation',
  ])
  await expect(relay.reader.call('finish_discovery')).rejects.toThrow('method_missing')
  await expect(relay.reader.call('invited_scope', { user_id: '747474' })).rejects.toThrow(
    'invalid_arguments',
  )
  current.bound.CHAT_ID = 'other'
  await expect(relay.reader.call('invited_scope')).rejects.toThrow('unverified_chat')
  current.bound.CHAT_ID = current.source.chat_id
  expect((await withdraw(item)).status).toBe(200)
  await expect(relay.reader.call('invited_scope')).rejects.toThrow('status_unknown')
  const next = request([id])
  await next.prepare()
  expect((await withdraw(item)).status).toBe(409)
  await next.withdraw()
})

it.each([
  ['withdraw', 'status_unknown'],
  ['switch', 'unverified_chat'],
  ['exception', 'unverified_chat'],
  ['expire', 'grant_ended'],
])('discards the response on %s during a read', async (action, denial) => {
  const { id } = await archive.entry('Do not release.')
  let failed = false
  const { request, current, host } = telegram(async (body) => {
    const response = await archive.reader(body)
    if (Reflect.get(body as object, 'params').name === 'reread_original') {
      if (action === 'withdraw') await withdraw(await review())
      if (action === 'switch') current.session_key = 'other'
      if (action === 'exception') failed = true
      if (action === 'expire') await expire()
    }
    return response
  })
  host.currentAdmission = () => {
    if (failed) throw new Error('sensitive detail')
    return current
  }
  const relay = request([id])
  await relay.prepare()
  await approve(await review())
  await relay.start()
  await expect(relay.reader.call('reread_original', { entryId: id })).rejects.toThrow(
    new RegExp('^' + denial + '$'),
  )
})

const expire = () =>
  archive.payload.db.drizzle.execute(
    sql`UPDATE agents SET invitation=jsonb_set(invitation,'{expires}','0'::jsonb) WHERE id=${archive.agentId}`,
  )

it('rejects expired consent and stale evidence before opening', async () => {
  const { id } = await archive.entry('Review this.')
  const { request } = telegram()
  const relay = request([id])
  await relay.prepare()
  await expire()
  const ended = await review()
  expect(ended.status).toBe('ended')
  expect((await approve(ended)).status).toBe(409)
  await expect(relay.start()).rejects.toThrow('expired')
  const next = request([id])
  await next.prepare()
  await archive.trash(id)
  expect((await approve(await review())).status).toBe(409)
  await expect(next.start()).rejects.toThrow('stale')
})

it('hides another owner’s pending approval even with a valid signed-in session', async () => {
  const { id } = await archive.entry('Owner only.')
  const relay = telegram().request([id])
  await relay.prepare()
  const { agentId, review: handle } = await review()
  const data = { email: randomUUID() + '@example.org', password: randomUUID() }
  const other = await archive.payload.create({ collection: 'users', data, overrideAccess: true })
  try {
    const { token } = await archive.payload.login({ collection: 'users', data })
    expect(token).toBeTruthy()
    const list = await dashboard({ action: 'chats' }, origin, token)
    expect(await list.json()).toEqual([])
    const decision = { action: 'approve', review: handle, agentId, allowSuggestion: false }
    expect((await dashboard(decision, origin, token)).status).toBe(409)
    expect((await dashboard({ action: 'revoke', agentId }, origin, token)).status).toBe(409)
    expect(await relay.start()).toBe('pending')
  } finally {
    await archive.payload.delete({ collection: 'users', id: other.id, overrideAccess: true })
  }
})

it.each(['expire', 'withdraw', 'forged counter', 'submit'])(
  'checks consent and evidence for a suggestion on %s',
  async (action) => {
    const evidence = await Promise.all(
      ['قرع الجرس.', 'The chime marked a pause.', 'The bell was silent.'].map(
        async (excerpt, i) => ({
          entryId: (await archive.entry(excerpt)).id,
          excerpt,
          start: 0,
          end: Array.from(excerpt).length,
          role: i === 2 ? 'counter' : 'support',
          stance: 'assert',
        }),
      ),
    )
    const offer = {
      evidence,
      title: archive.tag,
      model: 'synthetic',
      reading: 'A signal?',
      alternative: 'A coincidence.',
      whyNow: 'Two bells.',
      objection: 'Silence.',
      gap: 'Timing.',
      overturn: 'Unrelated events.',
      chronology: 'contrast',
      question: 'A pattern?',
    }
    const ids = evidence.map((item) => item.entryId)
    const { current, request } = telegram()
    const relay = request(ids, 'discover')
    await relay.prepare()
    const item = await review()
    expect((await approve(item)).status).toBe(409)
    expect(await relay.start()).toBe('pending')
    expect((await approve(item, true)).status).toBe(200)
    await relay.start()
    for (const entryId of ids) await relay.reader.call('reread_original', { entryId })
    const finish = () => relay.reader.call('finish_discovery', { offer })
    current.delegated = true
    await expect(finish()).rejects.toThrow('unverified_chat')
    current.delegated = false
    if (action === 'expire') await expire()
    if (action === 'withdraw') await withdraw(item)
    if (action === 'forged counter') evidence[2]!.excerpt = 'Invented.'
    if (action !== 'submit') {
      await expect(finish()).rejects.toThrow(/^(rpc_error|unavailable)$/)
      const result = await (await fixture.post({ action: 'list' })).json()
      expect(result.items).not.toContainEqual(expect.objectContaining({ title: archive.tag }))
      return
    }
    expect((await finish()).structuredContent).toEqual({ status: 'closed' })
    await expect(finish()).rejects.toThrow('closed')
    const { items }: { items: Discovery[] } = await (await fixture.post({ action: 'list' })).json()
    const matching = items.filter((d) => d.title === archive.tag)
    expect(matching).toHaveLength(1)
    expect(matching[0]).toMatchObject({ status: 'suggested', tentative: true, evidence })
    const { id, revision } = matching[0]!
    expect(
      (await fixture.post({ action: 'delete', id, revision, confirmDelete: true })).status,
    ).toBe(200)
  },
)
