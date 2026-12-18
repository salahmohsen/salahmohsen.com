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
  const apply = args.length === 1 && args[0] === '--apply'
  const target = new URL(ENV.DATABASE_URL)
  if (
    (args.length && !apply) ||
    !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
    target.search ||
    ENV.NODE_ENV !== 'test'
  )
    throw new Error('Local test environment required')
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
    'Goodreads import failed. Check the local target, CSV format and arguments.\n',
  )
  process.exitCode = 1
})
