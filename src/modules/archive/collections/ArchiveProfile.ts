import type { GlobalConfig } from 'payload'

import { isAdminUser } from '@/core/server/access'

import { bidi, validateCalendarDate, validateChapterEnd } from './fields'

export const ArchiveProfile = {
  slug: 'archive-profile',
  label: 'Life Profile',
  access: { read: isAdminUser, update: isAdminUser },
  admin: { group: 'Archive' },
  versions: false,
  fields: [
    { name: 'birthDate', type: 'date', validate: validateCalendarDate },
    {
      name: 'chapters',
      type: 'array',
      fields: [
        { name: 'label', type: 'text', required: true, admin: bidi },
        {
          type: 'row',
          fields: [
            { name: 'startDate', type: 'date', required: true, validate: validateCalendarDate },
            { name: 'endDate', type: 'date', validate: validateChapterEnd },
          ],
        },
      ],
    },
  ],
} satisfies GlobalConfig
