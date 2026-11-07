import path from 'path'
import { postgresAdapter } from '@payloadcms/db-postgres'
import { lexicalEditor } from '@payloadcms/richtext-lexical'
import { s3Storage } from '@payloadcms/storage-s3'
import { buildConfig } from 'payload'
import { fileURLToPath } from 'url'

import { Users } from './collections/Users'
import { Media } from './collections/Media'
import { Sites } from './collections/Sites'
import { Projects } from './collections/Projects'
import { Inquiries } from './collections/Inquiries'
import { Profile } from './globals/Profile'
import { DeveloperHomepage } from './globals/DeveloperHomepage'

const filename = fileURLToPath(import.meta.url)
const dirname = path.dirname(filename)
const publicMediaURL = process.env.R2_PUBLIC_URL?.replace(/\/$/, '')

export default buildConfig({
  admin: {
    user: Users.slug,
    importMap: {
      baseDir: path.resolve(dirname),
    },
  },
  collections: [Users, Media, Sites, Projects, Inquiries],
  globals: [Profile, DeveloperHomepage],
  editor: lexicalEditor(),
  secret: process.env.PAYLOAD_SECRET || '',
  typescript: {
    outputFile: path.resolve(dirname, 'payload-types.ts'),
  },
  db: postgresAdapter({
    pool: { connectionString: process.env.DATABASE_URL },
    push: false,
    migrationDir: path.resolve(dirname, 'migrations'),
  }),
  plugins:
    process.env.NODE_ENV === 'test' ||
    (process.env.NODE_ENV !== 'production' && !process.env.R2_ENDPOINT)
      ? [] // local disk uploads; production always uses R2
      : [
          s3Storage({
            collections: {
              media: publicMediaURL
                ? {
                    disablePayloadAccessControl: true,
                    generateFileURL: ({ filename, prefix }) => {
                      const key = prefix ? `${prefix}/${filename}` : filename
                      return `${publicMediaURL}/${key.split('/').map(encodeURIComponent).join('/')}`
                    },
                  }
                : true,
            },
            bucket: process.env.R2_BUCKET || '',
            config: {
              endpoint: process.env.R2_ENDPOINT,
              region: 'auto',
              credentials: {
                accessKeyId: process.env.R2_ACCESS_KEY_ID || '',
                secretAccessKey: process.env.R2_SECRET_ACCESS_KEY || '',
              },
              forcePathStyle: true,
            },
          }),
        ],
})
