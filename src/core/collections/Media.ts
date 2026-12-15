import { createFolderField, createTagField, type CollectionConfig } from 'payload'

import { publicReadAccess } from '../server/access'
import { Folders } from './Folders'
import { Tags } from './Tags'

export const Media = {
  slug: 'media',
  access: publicReadAccess,
  admin: { group: 'System' },
  fields: [
    { name: 'alt', type: 'text', required: true, localized: true },
    createFolderField({ relationTo: Folders.slug }),
    createTagField({ relationTo: Tags.slug }),
  ],
  upload: {
    staticDir: 'media',
    adminThumbnail: 'thumbnail',
    mimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif'],
  },
} satisfies CollectionConfig
