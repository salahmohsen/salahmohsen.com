import type { CollectionConfig } from 'payload'

import { privateAccess } from '@/core/server/access'

import { bidi, ownerBacklink, requiredTrimmed, selection } from './fields'

export const Inquiries = {
  slug: 'inquiries',
  access: privateAccess,
  admin: { group: 'Brain', useAsTitle: 'question' },
  trash: true,
  versions: { maxPerDoc: 50 },
  fields: [
    { name: 'question', type: 'textarea', required: true, validate: requiredTrimmed, admin: bidi },
    { name: 'context', type: 'textarea', admin: bidi },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'open',
      options: ['open', 'paused', 'closed'],
    },
    selection('entries'),
    selection('sources'),
    selection('encounters'),
    selection('claims'),
    selection('connections'),
    selection('mentions'),
    selection('creative-seeds', 'seeds'),
    ownerBacklink('projects', 'inquiries'),
  ],
} satisfies CollectionConfig
