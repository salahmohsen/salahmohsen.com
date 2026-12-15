import { createFolderField, createTagField, type CollectionConfig } from 'payload'

import { privateAccess } from '../server/access'
import { Folders } from './Folders'
import { Tags } from './Tags'

export const PrivateMedia = {
  slug: 'private-media',
  access: privateAccess,
  admin: { group: 'System' },
  fields: [
    { name: 'description', type: 'text' },
    createFolderField({ relationTo: Folders.slug }),
    createTagField({ relationTo: Tags.slug }),
  ],
  upload: {
    staticDir: 'private-media',
    crop: false,
    focalPoint: false,
    mimeTypes: [
      'application/pdf',
      'text/plain',
      'text/markdown',
      'text/csv',
      'application/json',
      'application/zip',
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/avif',
    ],
    modifyResponseHeaders: ({ headers }) => {
      headers.set('Cache-Control', 'private, no-store')
      headers.set('X-Content-Type-Options', 'nosniff')
      return headers
    },
  },
} satisfies CollectionConfig
