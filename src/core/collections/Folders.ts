import type { CollectionConfig } from 'payload'

import { privateAccess } from '../server/access'

export const Folders = {
  slug: 'folders',
  access: privateAccess,
  admin: { group: 'System', useAsTitle: 'name' },
  folders: true,
  fields: [{ name: 'name', type: 'text', required: true }],
} satisfies CollectionConfig
