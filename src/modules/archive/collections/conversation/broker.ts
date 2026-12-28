import { request } from 'node:http'
import { randomUUID } from 'node:crypto'
import { lstat } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import { z } from 'zod'
import { environment, mode, question, type Environment } from '../../model/conversation'
import { decision, type Inference } from './dialogue'
import { BrokerError, brokerErrorCode } from './failure'

const inferResponseLimit = 128000
const inspectResponseLimit = 150000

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

function parseBrokerErrorCode(raw: string) {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (
      parsed &&
      typeof parsed === 'object' &&
      !Array.isArray(parsed) &&
      Object.keys(parsed).length === 1 &&
      Object.hasOwn(parsed, 'errorCode')
    )
      return brokerErrorCode(Reflect.get(parsed, 'errorCode'))
  } catch {
    return undefined
  }
}

function httpDetail(status?: number) {
  return status !== undefined && Number.isInteger(status) && status >= 100 && status <= 599
    ? `broker_http_${status}`
    : 'broker_http_unknown'
}

function timedOut(error: unknown) {
  return error instanceof Error && error.name === 'TimeoutError'
}

function exchangeError(error: unknown, signal: AbortSignal) {
  if (error instanceof BrokerError) return error
  if (signal.aborted) {
    if (timedOut(signal.reason)) return new BrokerError('broker_timeout')
    if (error instanceof Error && error.name === 'AbortError') return error
    return signal.reason instanceof Error ? signal.reason : new BrokerError('broker_socket')
  }
  if (timedOut(error)) return new BrokerError('broker_timeout')
  return new BrokerError('broker_socket')
}

async function exchange(socketPath: string, body: object, signal: AbortSignal) {
  if (!isAbsolute(socketPath)) throw new BrokerError('broker_socket')
  const [directory, socket] = await Promise.all([
    lstat(dirname(socketPath)),
    lstat(socketPath),
  ]).catch(() => {
    throw new BrokerError('broker_socket')
  })
  if (
    !directory.isDirectory() ||
    !socket.isSocket() ||
    directory.uid !== socket.uid ||
    (directory.mode & 0o027) !== 0 ||
    (socket.mode & 0o007) !== 0
  )
    throw new BrokerError('broker_socket')
  return new Promise<unknown>((resolve, reject) => {
    const fail = (error: unknown) => reject(exchangeError(error, signal))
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
        res.on('error', fail)
        res.on('data', (chunk: string) => {
          data += chunk
          if (data.length > ('input' in body ? inferResponseLimit : inspectResponseLimit)) {
            const error = new BrokerError('broker_response_too_large')
            reject(error)
            res.destroy(error)
          }
        })
        res.on('end', () => {
          if (!res.complete) return reject(new BrokerError('broker_socket'))
          if (res.statusCode !== 200)
            return reject(new BrokerError(parseBrokerErrorCode(data) ?? httpDetail(res.statusCode)))
          try {
            resolve(JSON.parse(data))
          } catch {
            reject(new BrokerError('broker_bad_json'))
          }
        })
      },
    )
    req.on('error', fail)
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
        const parsed = decision.safeParse(await exchange(socketPath, frame, signal))
        if (!parsed.success) throw new BrokerError('decision_schema')
        return parsed.data
      } finally {
        indicator?.close()
      }
    },
  }) satisfies Broker
