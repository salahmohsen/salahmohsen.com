import 'dotenv/config'
import { randomBytes } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

const databaseURL =
  process.env.TEST_DATABASE_URL || 'postgres://postgres:postgres@localhost:54329/salahmohsen_test'
const target = new URL(databaseURL)
// Resetting a schema is destructive: this suite is intentionally local-only.
if (
  !['postgres:', 'postgresql:'].includes(target.protocol) ||
  target.search !== '' ||
  !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname) ||
  !target.pathname.endsWith('_test')
) {
  throw new Error('TEST_DATABASE_URL must target a localhost database whose name ends in _test.')
}
process.env.DATABASE_URL = databaseURL
process.env.PAYLOAD_SECRET = randomBytes(32).toString('hex')
process.env.TEST_MEDIA_DIR = mkdtempSync(path.join(tmpdir(), 'salahmohsen-media-'))
