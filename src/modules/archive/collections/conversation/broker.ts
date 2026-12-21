import { request } from 'node:http'
import { lstat } from 'node:fs/promises'
import { dirname, isAbsolute } from 'node:path'
import { z } from 'zod'
import { environment, question, type Environment } from '../../model/conversation'
import { decision, type Inference } from './dialogue'

export const contact = z.strictObject({
  environment,
  owner: z.int().positive(),
  binding: z.string().min(1),
  instance: z.uuid(),
  turn: z.uuid().optional(),
  question: question.optional(),
  continuation: z.uuid().optional(),
  multipart: z.literal(true).optional(),
})

export type Admission = { environment: Environment; turn?: string }
export type Broker = {
  inspect: (admission: Admission) => Promise<z.infer<typeof contact>>
  infer: (
    admission: Admission & { instance: string },
    input: Inference,
    signal: AbortSignal,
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
          if (data.length > 64000) res.destroy(new Error('Oversized'))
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
export const privateBroker = (socketPath: string) =>
  ({
    inspect: async (admission) =>
      contact.parse(await exchange(socketPath, admission, AbortSignal.timeout(2500))),
    infer: async (admission, input, signal) =>
      decision.parse(await exchange(socketPath, { ...admission, input }, signal)),
  }) satisfies Broker
