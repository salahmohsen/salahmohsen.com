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
    {
      name: 'scopedReader',
      type: 'checkbox',
      defaultValue: false,
      access: { update: () => false },
      admin: { description: 'Restrict this key to invited originals. This choice is permanent.' },
    },
    {
      name: 'invitation',
      type: 'json',
      hidden: true,
      access: { read: () => false, create: () => false, update: () => false },
    },
  ],
  versions: false,
} satisfies CollectionConfig
