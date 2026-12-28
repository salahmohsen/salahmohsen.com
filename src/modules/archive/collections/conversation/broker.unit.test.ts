import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { expect, it, onTestFinished } from 'vitest'
import { privateBroker } from './broker'

function gate() {
  let open!: () => void
  const ready = new Promise<void>((resolve) => {
    open = resolve
  })
  return { open, ready }
}

it.each(['late', 'failed', 'cancelled'])(
  'keeps a %s typing check independent of the inference result',
  async (mode) => {
    const folder = await mkdtemp('/tmp/typing-')
    const socket = join(folder, 'broker.sock')
    const release = gate()
    const checking = gate()
    const permission = gate()
    const stopped = gate()
    const controller = new AbortController()
    let requests = 0
    let stops = 0
    const server = createServer((_req, res) => {
      requests++
      void release.ready.then(() => res.end(JSON.stringify({ answer: 'Synthetic' })))
    })
    try {
      server.listen(socket)
      await once(server, 'listening')
      await chmod(socket, 0o600)
      const answer = privateBroker(socket).infer(
        { environment: 'telegram', turn: randomUUID(), instance: randomUUID() },
        { messages: [], steps: [], guide: 'Synthetic', tools: [], final: true },
        controller.signal,
        {
          authorized: async () => {
            checking.open()
            if (mode === 'failed') throw new Error('Unavailable')
            await permission.ready
            return true
          },
          stop: () => {
            stops++
            stopped.open()
          },
        },
      )
      await checking.ready
      if (mode === 'failed') await stopped.ready
      if (mode === 'cancelled') {
        controller.abort()
        await expect(answer).rejects.toMatchObject({ name: 'AbortError' })
      } else {
        release.open()
        await expect(answer).resolves.toEqual({ answer: 'Synthetic' })
      }
      permission.open()
      if (mode === 'late') await setImmediate()
      else await stopped.ready
      expect(stops).toBe(mode === 'late' ? 0 : 1)
      expect(requests).toBe(1)
    } finally {
      release.open()
      server.close()
      await rm(folder, { recursive: true, force: true })
    }
  },
)

async function socketFixture(status: number, body?: string) {
  const folder = await mkdtemp('/tmp/broker-')
  const socket = join(folder, 'broker.sock')
  const server = createServer((_request, response) => {
    if (body !== undefined) response.writeHead(status).end(body)
  })
  onTestFinished(async () => {
    server.close()
    server.closeAllConnections()
    await rm(folder, { recursive: true, force: true })
  })
  server.listen(socket)
  await once(server, 'listening')
  await chmod(socket, 0o600)
  return socket
}

function ask(socket: string, signal = new AbortController().signal) {
  return privateBroker(socket).infer(
    { environment: 'dashboard', instance: randomUUID() },
    { messages: [], steps: [], guide: 'Synthetic', tools: [], final: true },
    signal,
    undefined,
  )
}

it('accepts an escaped 48000-unit draft and exactly 128000 units on the inference socket', async () => {
  const sources = ['قبل المطر', 'بعد العاصفة'].map((anchor) => ({ handle: randomUUID(), anchor }))
  const draft = (first: string) => {
    const claims = Array.from({ length: 40 }, (_, index) => ({
      text: index ? 'تغيّر الطقس. '.repeat(45) : first,
      sources,
    }))
    return JSON.stringify({ claims }, null, '\t'.repeat(8))
  }
  const escaped = draft('س'.repeat(48000 - draft('').length))
  expect(escaped).toHaveLength(48000)
  const wrapper = JSON.stringify({ answer: escaped })
  expect(wrapper.length).toBeGreaterThan(64000)
  await expect(ask(await socketFixture(200, wrapper))).resolves.toEqual({ answer: escaped })

  const answer = 'س'.repeat(128000 - JSON.stringify({ answer: '' }).length)
  const exact = JSON.stringify({ answer })
  expect(exact).toHaveLength(128000)
  await expect(ask(await socketFixture(200, exact))).resolves.toEqual({ answer })
})

it.each([
  [403, '{"errorCode":"stream_line_too_large"}', 'stream_line_too_large'],
  [403, '{"errorCode":"stream_bytes_too_large"}', 'stream_bytes_too_large'],
  [403, '{"errorCode":"stream_too_large"}', 'broker_http_403'],
  [403, '{"errorCode":"upstream_http_5xx"}', 'upstream_http_5xx'],
  [403, '{}', 'broker_http_403'],
  [403, '{"errorCode":"secret question"}', 'broker_http_403'],
  [403, '{"errorCode":"broker_socket"}', 'broker_http_403'],
  [403, '{"errorCode":"upstream_auth","extra":"secret"}', 'broker_http_403'],
  [502, 'private gateway failure', 'broker_http_502'],
  [200, 'secret', 'broker_bad_json'],
  [200, '{"unexpected":"secret"}', 'decision_schema'],
  [200, 'x'.repeat(128001), 'broker_response_too_large'],
] as const)('reports only a bounded diagnostic for response %#', async (status, body, detail) => {
  const socket = await socketFixture(status, body)
  await expect(ask(socket)).rejects.toMatchObject({ name: 'BrokerError', message: detail, detail })
})

it('distinguishes missing sockets, expired deadlines and manual cancellation', async () => {
  const socket = await socketFixture(200)
  await expect(ask(socket + '.missing')).rejects.toMatchObject({ detail: 'broker_socket' })
  await expect(ask(socket, AbortSignal.timeout(1))).rejects.toMatchObject({
    detail: 'broker_timeout',
  })
  const controller = new AbortController()
  const result = ask(socket, controller.signal)
  controller.abort(new Error('secret reason'))
  await expect(result).rejects.toMatchObject({ name: 'AbortError' })
})
