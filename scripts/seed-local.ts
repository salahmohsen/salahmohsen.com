import { getPayload } from 'payload'
import config from '../src/payload.config'
import { seedPlaceholderContent } from '../src/seed/placeholder'

const databaseURL = new URL(process.env.DATABASE_URL || 'invalid:')
if (
  process.env.NODE_ENV === 'production' ||
  databaseURL.search !== '' ||
  !['postgres:', 'postgresql:'].includes(databaseURL.protocol) ||
  !['localhost', '127.0.0.1', '[::1]'].includes(databaseURL.hostname)
) {
  throw new Error('Placeholder seeding requires nonproduction and a localhost DATABASE_URL.')
}

const payload = await getPayload({ config })
console.log(await seedPlaceholderContent(payload))
await payload.destroy()
process.exit(0)
