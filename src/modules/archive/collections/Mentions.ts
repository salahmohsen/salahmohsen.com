import type { CollectionConfig } from 'payload'

import { archiveReadOnlyForAgents } from '@/core/server/access'

import { bidi, languages, validateCalendarDate } from './fields'

export const Mentions = {
  slug: 'mentions',
  access: archiveReadOnlyForAgents,
  admin: {
    group: 'Archive',
    useAsTitle: 'verbatimExcerpt',
    defaultColumns: ['verbatimExcerpt', 'voiceType', 'stance', 'occurredAt'],
  },
  versions: false,
  fields: [
    { name: 'verbatimExcerpt', type: 'textarea', required: true, admin: bidi },
    {
      type: 'row',
      fields: [
        { name: 'entry', type: 'relationship', relationTo: 'entries', required: true },
        { name: 'claim', type: 'relationship', relationTo: 'claims', required: true },
      ],
    },
    {
      type: 'row',
      fields: [
        {
          name: 'voiceType',
          type: 'select',
          required: true,
          options: ['self', 'work', 'external-person'],
        },
        { name: 'stance', type: 'select', options: ['assert', 'lean', 'hunch', 'reject'] },
      ],
    },
    {
      name: 'work',
      type: 'relationship',
      relationTo: 'works',
      admin: { condition: (data) => data.voiceType === 'work' },
    },
    {
      name: 'person',
      type: 'relationship',
      relationTo: 'people',
      admin: { condition: (data) => data.voiceType === 'external-person' },
    },
    {
      name: 'speakerLabel',
      type: 'text',
      admin: { ...bidi, condition: (data) => data.voiceType !== 'self' },
    },
    {
      name: 'language',
      type: 'select',
      options: languages,
      admin: { position: 'sidebar' },
    },
    {
      name: 'occurredAt',
      type: 'date',
      validate: validateCalendarDate,
      admin: { position: 'sidebar' },
    },
    {
      name: 'observedAt',
      type: 'date',
      validate: validateCalendarDate,
      admin: { position: 'sidebar' },
    },
    {
      name: 'alwaysOnCandidate',
      type: 'checkbox',
      defaultValue: false,
      admin: { position: 'sidebar' },
    },
  ],
} satisfies CollectionConfig
