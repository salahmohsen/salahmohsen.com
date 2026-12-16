import type { GlobalConfig } from 'payload'

import { isAdminUser } from '@/core/server/access'

export const ArchiveProfile = {
  slug: 'archive-profile',
  access: { read: isAdminUser, update: isAdminUser },
  admin: { group: 'Archive' },
  versions: false,
  fields: [{ name: 'birthDate', type: 'date' }],
} satisfies GlobalConfig
