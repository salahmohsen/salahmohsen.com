import type { CollectionConfig } from 'payload'

import { privateAccess } from '../server/access'

export const Agents = {
  slug: 'agents',
  access: privateAccess,
  admin: {
    group: 'System',
    useAsTitle: 'name',
    defaultColumns: ['name', 'apiKeyLast4', 'updatedAt'],
  },
  auth: { useAPIKey: true, disableLocalStrategy: true },
  fields: [
    { name: 'name', type: 'text', required: true, unique: true },
    { name: 'notes', type: 'textarea' },
  ],
  versions: false,
} satisfies CollectionConfig
