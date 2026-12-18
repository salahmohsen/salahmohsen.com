import type { CollectionConfig } from 'payload'

import { privateAccess } from '@/core/server/access'

import { bidi, selection } from './fields'

export const Projects = {
  slug: 'projects',
  access: privateAccess,
  admin: { group: 'Brain', useAsTitle: 'title' },
  trash: true,
  versions: { maxPerDoc: 50 },
  fields: [
    { name: 'title', type: 'text', required: true, admin: bidi },
    { name: 'form', type: 'text', admin: bidi },
    { name: 'intent', type: 'textarea', admin: bidi },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'planned',
      options: ['planned', 'active', 'paused', 'completed', 'archived'],
    },
    selection('inquiries'),
    selection('entries'),
    selection('sources'),
    selection('creative-seeds', 'seeds'),
  ],
} satisfies CollectionConfig
