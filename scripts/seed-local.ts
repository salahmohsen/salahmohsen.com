import { getPayload } from 'payload'
import config from '../src/payload.config'
import { seedPlaceholderContent } from '../src/seed/placeholder'

if (process.env.CLOUDFLARE_ENV !== 'local') {
  throw new Error('Placeholder seeding only runs with CLOUDFLARE_ENV=local.')
}

const payload = await getPayload({ config })
console.log(await seedPlaceholderContent(payload))
await payload.destroy()
process.exit(0)
