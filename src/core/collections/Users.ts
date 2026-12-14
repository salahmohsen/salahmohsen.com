import type { CollectionConfig } from 'payload'

import { privateAccess } from '../server/access'

export const Users = {
  slug: 'users',
  access: privateAccess,
  admin: { group: 'System', useAsTitle: 'email' },
  auth: true,
  fields: [],
  versions: false,
} satisfies CollectionConfig
