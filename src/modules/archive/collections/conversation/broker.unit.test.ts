import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmod, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { expect, it } from 'vitest'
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
          stop: stopped.open,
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
      await stopped.ready
      expect(requests).toBe(1)
    } finally {
      release.open()
      server.close()
      await rm(folder, { recursive: true, force: true })
    }
  },
)
