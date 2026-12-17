import type { GlobalConfig } from 'payload'

import { isAdminUser } from '@/core/server/access'

import { validateCalendarDate } from './fields'

export const ArchiveProfile = {
  slug: 'archive-profile',
  access: { read: isAdminUser, update: isAdminUser },
  admin: { group: 'Archive' },
  versions: false,
  fields: [{ name: 'birthDate', type: 'date', validate: validateCalendarDate }],
} satisfies GlobalConfig
