import { request } from 'node:http'
import { randomUUID } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import { z } from 'zod'
import { environment, mode, question, type Environment } from '../../model/conversation'
import { decision, type Inference } from './dialogue'

export const contact = z.strictObject({
  environment,
  owner: z.int().positive(),
  binding: z.string().min(1),
  instance: z.uuid(),
  turn: z.uuid().optional(),
  reset: mode.optional(),
  question: question.optional(),
  continuation: z.uuid().optional(),
  multipart: z.literal(true).optional(),
  typing: z.literal(true).optional(),
  sourceLinks: z.literal(true).optional(),
})

export type Admission = { environment: Environment; turn?: string }
type Typing = { authorized: () => Promise<boolean>; stop: () => void }
type Session = Admission & { instance: string }
export type Broker = {
  inspect: (admission: Admission) => Promise<z.infer<typeof contact>>
  infer: (
    admission: Session,
    input: Inference,
    signal: AbortSignal,
    typing?: Typing,
  ) => Promise<z.infer<typeof decision>>
}

async function exchange(socketPath: string, body: object, signal: AbortSignal) {
  if (!isAbsolute(socketPath)) throw new Error('Missing private socket')
  const [directory, socket] = await Promise.all([lstat(dirname(socketPath)), lstat(socketPath)])
  if (
    !directory.isDirectory() ||
    !socket.isSocket() ||
    directory.uid !== socket.uid ||
    (directory.mode & 0o027) !== 0 ||
    (socket.mode & 0o007) !== 0
  )
    throw new Error('Unsafe broker')
  return new Promise<unknown>((resolve, reject) => {
    const req = request(
      {
        socketPath,
        path: '/conversation',
        method: 'POST',
        agent: false,
        signal,
        headers: { 'Content-Type': 'application/json' },
      },
      (res) => {
        let data = ''
        res.setEncoding('utf8')
        res.on('error', reject)
        res.on('data', (chunk: string) => {
          data += chunk
          if (data.length > ('input' in body ? 64000 : 150000)) res.destroy(new Error('Oversized'))
        })
        res.on('end', () => {
          try {
            if (res.statusCode !== 200) throw new Error('Unavailable')
            resolve(JSON.parse(data))
          } catch (error) {
            reject(error)
          }
        })
      },
    )
    req.on('error', reject)
    req.end(JSON.stringify(body))
  })
}
function indicate(socketPath: string, session: Session, signal: AbortSignal, typing: Typing) {
  const step = randomUUID()
  const done = new AbortController()
  let sequence = 0
  const fail = () => {
    if (signal.aborted || !done.signal.aborted) typing.stop()
  }
  const schedule = (delay: number) =>
    setTimeout(() => {
      void renew().catch(fail)
    }, delay)
  async function renew() {
    const active = AbortSignal.any([signal, done.signal, AbortSignal.timeout(1500)])
    active.throwIfAborted()
    if (!(await typing.authorized())) return fail()
    active.throwIfAborted()
    const pulse = { ...session, step, sequence: ++sequence, expires: Date.now() + 500 }
    const result = await exchange(socketPath, pulse, active)
    if (result === 'closed') return
    if (result !== true) return fail()
    active.throwIfAborted()
    timer = schedule(3500)
  }
  let timer = schedule(1000)
  return {
    step,
    close() {
      clearTimeout(timer)
      done.abort()
    },
  }
}

export const privateBroker = (socketPath: string) =>
  ({
    inspect: async (admission) => {
      const probe = admission.turn
        ? { ...admission, supportsTyping: true, supportsSourceLinks: true }
        : admission
      return contact.parse(await exchange(socketPath, probe, AbortSignal.timeout(2500)))
    },
    infer: async (admission, input, signal, typing) => {
      const indicator = typing && indicate(socketPath, admission, signal, typing)
      try {
        const frame = { ...admission, input, step: indicator?.step }
        return decision.parse(await exchange(socketPath, frame, signal))
      } finally {
        indicator?.close()
      }
    },
  }) satisfies Broker
