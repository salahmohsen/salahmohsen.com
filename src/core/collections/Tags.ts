import type { CollectionConfig } from 'payload'

import { privateAccess } from '../server/access'

export const Tags = {
  slug: 'tags',
  access: privateAccess,
  admin: { group: 'System', useAsTitle: 'name' },
  tags: true,
  fields: [{ name: 'name', type: 'text', required: true }],
} satisfies CollectionConfig
