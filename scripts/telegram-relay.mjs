import { readSync, writeSync } from 'node:fs'
import { hermesReader } from '../src/modules/archive/server/hermes-reader.ts'

function exchange(kind, data) {
  const output = Buffer.from(JSON.stringify({ kind, data }) + '\n')
  for (let i = 0; i < output.length;) i += writeSync(1, output, i)
  const input = Buffer.alloc(1024 * 1024)
  let length = 0
  while (input[length - 1] !== 10) {
    const n = readSync(0, input, length, input.length - length)
    if (!n) throw new Error('closed')
    length += n
  }
  return JSON.parse(input.toString('utf8', 0, length))
}

function channel(kind, data) {
  return Promise.resolve(Response.json(exchange(kind, data)))
}

async function run() {
  const admission = Symbol()
  const { pin, ids } = exchange('open')
  const { ownerId, telegramId: chat } = pin
  const relay = hermesReader(
    {
      owner: (command) => channel('owner', { ownerId, chat, command }),
      reader: (body) => channel('reader', body),
      currentAdmission: () => ({ ...exchange('verify'), admission }),
    },
    { ...pin, admission },
    ids,
    'read',
  )
  await relay.prepare()
  let scope = await relay.start()
  while (scope === 'pending') {
    exchange('pending')
    scope = await relay.start()
  }
  const tools = relay.reader.list().filter((item) => item.name !== 'close_invitation')
  let request = exchange('ready', { scope, tools })
  while (request !== null) {
    const { name, args } = request
    if (!tools.some((item) => item.name === name)) throw new Error('denied')
    const result = await relay.reader.call(name, args)
    request = exchange('result', result.structuredContent)
  }
  await relay.reader.call('invited_scope')
  await relay.reader.call('close_invitation')
}

try {
  await run()
} catch {
  process.exitCode = 1
}
