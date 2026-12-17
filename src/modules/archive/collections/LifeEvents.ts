import type { CollectionConfig } from 'payload'

import { adminOnlyField, archiveCreateForAgents } from '@/core/server/access'

import { bidi, datePrecisionField, validateCalendarDate } from './fields'

export const LifeEvents = {
  slug: 'life-events',
  access: archiveCreateForAgents,
  admin: {
    group: 'Archive',
    useAsTitle: 'title',
    defaultColumns: ['title', 'occurredAt', 'datePrecision', 'era', 'status'],
  },
  enableQueryPresets: true,
  llmInstructions:
    'Dated life events. Agents can find, count and create events; new events stay proposed until a user confirms them. Link the entries that support an event in sourceEntries.',
  versions: false,
  fields: [
    { name: 'title', type: 'text', required: true, admin: bidi },
    {
      type: 'row',
      fields: [
        { name: 'occurredAt', type: 'date', validate: validateCalendarDate },
        datePrecisionField(),
        { name: 'era', type: 'text', admin: bidi },
      ],
    },
    { name: 'sourceEntries', type: 'relationship', relationTo: 'entries', hasMany: true },
    {
      type: 'collapsible',
      label: 'Date Provenance & Dedup',
      admin: { initCollapsed: true },
      fields: [
        {
          name: 'dateProvenance',
          type: 'group',
          fields: [
            { name: 'anchorPhrase', type: 'text', admin: bidi },
            { name: 'computedFrom', type: 'text' },
          ],
        },
        {
          name: 'possibleDuplicateOf',
          type: 'relationship',
          relationTo: 'life-events',
          access: adminOnlyField,
        },
      ],
    },
    {
      name: 'status',
      type: 'select',
      options: ['proposed', 'confirmed', 'dismissed'],
      defaultValue: 'proposed',
      access: adminOnlyField,
      admin: { position: 'sidebar' },
    },
    {
      name: 'people',
      type: 'relationship',
      relationTo: 'people',
      hasMany: true,
      admin: { position: 'sidebar' },
    },
  ],
} satisfies CollectionConfig
