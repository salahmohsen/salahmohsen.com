import config from '@payload-config'
import { createPayloadRequest, getPayload } from 'payload'
import { text } from 'node:stream/consumers'
import { ENV } from 'varlock/env'

import { inTransaction } from '../collections/mcp/db'
import { reconcile } from '../collections/providers/reconcile'
import { goodreadsPlan } from './goodreads'

const main = async () => {
  const args = process.argv.slice(
    process.argv.findIndex((arg) => arg.endsWith('/goodreads.cli.ts')) + 1,
  )
  const deployed = args[0] === '--deployed'
  const mode = deployed ? args.slice(1) : args
  const apply = mode.length === 1 && mode[0] === '--apply'
  const target = new URL(ENV.DATABASE_URL)
  if (
    (mode.length && !apply) ||
    !['postgres:', 'postgresql:'].includes(target.protocol) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    target.search ||
    ENV.NODE_ENV !== (deployed ? 'production' : 'test')
  )
    throw new Error('Database target and import mode do not match')
  const { records, invalid } = goodreadsPlan(await text(process.stdin))
  const payload = await getPayload({ config })
  try {
    const req = await createPayloadRequest({ payload })
    const { sources, encounters, review, missing } = await inTransaction(req, () =>
      reconcile(req, { records, origin: 'goodreads', apply, full: true }),
    )
    process.stdout.write(
      JSON.stringify({
        apply,
        invalid,
        sources,
        encounters,
        missing: missing.length,
        review: review.length,
      }) + '\n',
    )
  } finally {
    await payload.destroy()
  }
}

await main().catch(() => {
  process.stderr.write(
    'Goodreads import failed. Check the database target, CSV format and arguments.\n',
  )
  process.exitCode = 1
})
