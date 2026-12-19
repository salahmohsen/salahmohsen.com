import config from '@payload-config'
import { createPayloadRequest, getPayload } from 'payload'
import { text } from 'node:stream/consumers'
import { ENV } from 'varlock/env'

import { inTransaction } from '../collections/mcp/db'
import { reconcile } from '../collections/providers/reconcile'
import { goodreadsPlan } from './goodreads'

const importMode = (args: string[]) => {
  const deployed = args[0] === '--deployed'
  const mode = args.slice(Number(deployed))
  if (!mode.length) return { deployed, apply: false }
  if (mode.length !== 1 || mode[0] !== '--apply') throw new Error('Unknown import option')
  return { deployed, apply: true }
}

const localPostgres = (target: URL) =>
  ['postgres:', 'postgresql:'].includes(target.protocol) &&
  ['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) &&
  !target.search
const verifyTarget = (deployed: boolean) => {
  const target = new URL(ENV.DATABASE_URL)
  if (!localPostgres(target) || ENV.NODE_ENV !== (deployed ? 'production' : 'test'))
    throw new Error('Database target and import mode do not match')
}
const main = async () => {
  const args = process.argv.slice(
    process.argv.findIndex((arg) => arg.endsWith('/goodreads.cli.ts')) + 1,
  )
  const { deployed, apply } = importMode(args)
  verifyTarget(deployed)
  const { records, invalid } = goodreadsPlan(await text(process.stdin))
  const payload = await getPayload({ config, disableDBConnect: true, disableOnInit: true })
  try {
    payload.db.prodMigrations = undefined
    payload.db.extensions = {}
    payload.db.disableCreateDatabase = true
    if (!apply) payload.db.poolOptions.options = '-c default_transaction_read_only=on'
    if (!payload.db.connect) throw new Error('Postgres required')
    await payload.db.connect({ hotReload: true })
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
