import { expect, it } from 'vitest'
import { captureEvents } from '../../../../../test/evlog.test-utils'
import { ConversationError } from '../error'
import { inference, readReply, type Inference } from './dialogue'
import { BrokerError, observed } from './failure'
import { thinking } from './time'

const question = 'Synthetic private prompt'
const anchor = 'green shutters'
const original = {
  id: 9,
  body: 'The green shutters were closed.',
  kind: 'note',
  title: 'Private title',
  language: 'en',
  occurredAt: null,
  writtenAt: null,
  datePrecision: null,
  sourceUrl: null,
  updatedAt: '',
  transaction: '',
  relation: '',
  fingerprint: 'synthetic',
}
const read = { call: 'open', name: 'reread_original', input: { entryId: 9 } }
const broken = { answer: 'private invalid draft' }
const webAction = { answer: JSON.stringify({ search_web: 'garden' }) }
const accepted = 'The house may have been empty.'
const run = observed('telegram', readReply)
type Options = Parameters<typeof run>[0]
type Result = Awaited<ReturnType<Options['infer']>>
type Action = Result | Error | ((frame: Inference) => Result)

function claim(text: string) {
  return ({ steps }: Inference) => {
    const { handle } = steps[0]!.result as { handle: string }
    return { answer: JSON.stringify({ claims: [{ text, sources: [{ handle, anchor }] }] }) }
  }
}

function scripted(
  actions: Action[],
  {
    start = Date.now(),
    revokeAt,
    editAt,
    content = 'Private web result',
  }: { content?: string; start?: number; revokeAt?: number; editAt?: number } = {},
) {
  const events = captureEvents()
  const frames: Inference[] = []
  let checks = 0
  const turn = run({
    question,
    messages: [{ role: 'user', text: question }],
    start,
    multipart: true,
    scope: 'writing',
    web: { searchWeb: async () => ({ content }) },
    check: async () => {
      checks++
      if (checks === revokeAt) throw new ConversationError('access')
      const row = checks === editAt ? { ...original, body: original.body + ' Again.' } : original
      return {
        rows: new Map([[9, row]]),
        scope: 'writing',
        version: 'fixture',
        web: { links: false, search: true },
        stillAuthorized: async () => true,
      }
    },
    infer: async (frame) => {
      const action = actions[frames.length]
      frames.push(structuredClone(frame))
      if (!action || action instanceof Error) throw action
      return typeof action === 'function' ? action(frame) : action
    },
  })
  function verify(outcome: string, steps: number, repairReasons: string[], extra = {}) {
    expect(frames).toHaveLength(steps + repairReasons.length)
    expect(events).toMatchObject([
      {
        event: 'archive.turn',
        channel: 'telegram',
        outcome,
        steps,
        repairAttempts: repairReasons.length,
        repairReasons,
        ...extra,
      },
    ])
    expect(JSON.stringify(events)).not.toMatch(
      /private|synthetic|shutters|house|draft marker|garden|https?:/iu,
    )
    for (const frame of frames) {
      expect(Number.isInteger(frame.timeoutMs)).toBe(true)
      expect(frame.timeoutMs).toBeGreaterThan(0)
      expect(frame.timeoutMs).toBeLessThanOrEqual(thinking)
      if (frame.final) {
        expect(frame.tools).toEqual([])
        expect(frame.steps.length).toBeGreaterThan(0)
      }
    }
  }
  return { turn, frames, verify }
}

function browse(length: number) {
  return Array.from({ length }, (_, i) => ({
    call: String(i),
    name: 'browse_originals',
    input: {},
  }))
}

it('repairs a rejected final answer after fifteen reads without adding a step or disclosing text', async () => {
  const reads = browse(14)
  const { turn, frames, verify } = scripted([
    read,
    ...reads,
    claim('Draft marker [1]'),
    claim(accepted),
  ])
  const reply = await turn
  expect(reply.answer).toContain(accepted)
  expect(reply.evidence?.sources).toHaveLength(1)
  verify('ok', 16, ['claim_markup'])
  const initial = frames[15]!
  const repair = frames[16]!
  expect(initial.final).toBe(true)
  expect(repair.steps).toHaveLength(15)
  expect(repair).toMatchObject({
    final: true,
    tools: [],
    messages: initial.messages,
    steps: initial.steps,
  })
  expect(repair.guide).toContain('claim_markup')
  expect(repair.guide).toContain('markup_syntax')
  expect(repair.guide).toContain('1 of 2')
  expect(repair.guide).not.toMatch(/synthetic private|draft marker|shutters|search_web/iu)
})

it('repairs two different failures with the same verified context', async () => {
  const { turn, frames, verify } = scripted([read, broken, claim('See E12.'), claim(accepted)])
  expect((await turn).answer).toContain(accepted)
  verify('ok', 2, ['json_parse', 'claim_reserved_locator'])
  expect(frames[2]!.final).toBe(true)
  expect(frames[3]!.guide).toContain('2 of 2')
  expect(frames[3]!.guide).toContain('locator_explicit_ref')
  expect(frames[3]!.steps).toEqual(frames[1]!.steps)
})

it('withholds the third rejection with its final classification', async () => {
  const { turn, verify } = scripted([read, broken, claim('See E12.'), claim('See forged.example')])
  await expect(turn).rejects.toThrow('Unverified citation')
  verify('unavailable', 2, ['json_parse', 'claim_reserved_locator'], {
    reason: 'claim_url',
    detail: 'url_domain',
  })
})

it.each([20000, 19000])('skips repairs with at most %i ms remaining', async (remaining) => {
  const { turn, verify } = scripted([read, broken], { start: Date.now() - (thinking - remaining) })
  await expect(turn).rejects.toThrow('Unverified citation')
  verify('unavailable', 2, [], { reason: 'json_parse' })
})

it.each([
  [new ConversationError('access'), 'access'],
  [new ConversationError('restart'), 'restart'],
  [new BrokerError('upstream_http_5xx'), 'provider_error'],
  [new DOMException(question, 'AbortError'), 'provider_abort'],
] as const)('does not repair provider or authorization errors %#', async (error, reason) => {
  const { turn, verify } = scripted([read, error])
  await expect(turn).rejects.toThrow()
  verify('unavailable', 2, [], { reason })
})

it.each([4, 6])('checks the latest passage on release at check %i', async (editAt) => {
  const actions = editAt === 4 ? [read] : [read, broken]
  const { turn, verify } = scripted([...actions, claim(accepted)], { editAt })
  await expect(turn).rejects.toThrow('Unverified citation')
  verify('unavailable', 2, editAt === 4 ? [] : ['json_parse'], { reason: 'passage_changed' })
})

it.each([
  [[{ answer: '[private]' }], 'claim_markup'],
  [[webAction, broken], 'json_parse'],
] as [Result[], string][])(
  'never sends a final frame without archive reads %#',
  async (actions, reason) => {
    const { turn, verify, frames } = scripted(actions)
    await expect(turn).rejects.toThrow('Unverified citation')
    verify('unavailable', actions.length, [], { reason })
    expect(frames.every((frame) => !frame.final)).toBe(true)
  },
)

it.each([5, 6])(
  'respects revoked access on either side of repair at check %i',
  async (revokeAt) => {
    const { turn, verify } = scripted([read, broken, claim(accepted)], { revokeAt })
    await expect(turn).rejects.toThrow('access')
    verify('unavailable', 2, revokeAt === 5 ? [] : ['json_parse'], { reason: 'access' })
  },
)

it.each([
  [read, 'limit'],
  [webAction, 'tool_input'],
] as const)('rejects further actions during repair %#', async (action, reason) => {
  const { turn, verify } = scripted([read, broken, action])
  await expect(turn).rejects.toThrow()
  verify('unavailable', 2, ['json_parse'], { reason, webActions: [] })
})

const bytes = (frame: Inference) => Buffer.byteLength(JSON.stringify(frame))

it('counts the timeout in the exact byte limit of the transmitted frame', () => {
  const build = (text: string) =>
    inference([{ role: 'user', text }], [], 'writing', { time: 'clock', timeoutMs: thinking })
  const text = 'س' + 'x'.repeat(900000 - bytes(build('س')))
  const frame = build(text)
  expect(frame.timeoutMs).toBe(thinking)
  expect(bytes(frame)).toBe(900000)
  expect(() => build(text + 'x')).toThrow('limit')
})

it('uses integer timeouts on both sides of a repair for a fractional start', async () => {
  const { turn, verify } = scripted([read, broken, claim(accepted)], { start: Date.now() - 1000.5 })
  await turn
  verify('ok', 2, ['json_parse'])
})

async function webCapacity(actions: Action[]) {
  const { turn, frames } = scripted([...actions, claim(accepted)], { content: 'x' })
  await turn
  const last = frames.at(-1)!
  expect(last.messages).toHaveLength(2)
  return 900000 - bytes(last) + 1
}

it.each([0, 1])('freezes web visibility across both repairs at capacity plus %i', async (extra) => {
  const actions = [read, webAction]
  const content = 'x'.repeat((await webCapacity(actions)) + extra)
  const { turn, frames, verify } = scripted([...actions, broken, broken, claim(accepted)], {
    content,
  })
  await turn
  verify('ok', 3, ['json_parse', 'json_parse'])
  const visible = frames[2]!.messages
  expect(visible).toHaveLength(extra ? 1 : 2)
  for (const repair of frames.slice(3)) {
    expect(repair.messages).toEqual(visible)
    expect(bytes(repair)).toBeLessThanOrEqual(900000)
  }
})

it('withholds a repair that cannot fit the original web context without counting it', async () => {
  const actions = [read, ...browse(13), webAction]
  const content = 'x'.repeat(await webCapacity(actions))
  const { turn, frames, verify } = scripted([...actions, broken], { content })
  await expect(turn).rejects.toThrow('limit')
  expect(bytes(frames[15]!)).toBe(900000)
  expect(frames[15]!.messages).toHaveLength(2)
  verify('unavailable', 16, [], { reason: 'limit' })
})
