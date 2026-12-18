import type { CollectionConfig } from 'payload'

import { adminOnlyField, archiveReadOnlyForAgents, isAdminUserField } from '@/core/server/access'

import { lockEntryLinks, requireLiveEntries, unlinkFromEntries } from './entry-links'
import { bidi, datePrecisionField, validateCalendarDate } from './fields'

export const LifeEvents = {
  slug: 'life-events',
  access: archiveReadOnlyForAgents,
  admin: {
    group: 'Brain',
    useAsTitle: 'title',
    defaultColumns: ['title', 'occurredAt', 'datePrecision', 'status'],
  },
  enableQueryPresets: true,
  llmInstructions:
    'Dated life events. Read only. Distinguish proposed events from owner-confirmed events. Never infer personal history.',
  hooks: {
    afterDelete: [unlinkFromEntries('life-events')],
    beforeOperation: [lockEntryLinks],
  },
  versions: false,
  fields: [
    { name: 'title', type: 'text', required: true, admin: bidi },
    {
      type: 'row',
      fields: [
        { name: 'occurredAt', type: 'date', validate: validateCalendarDate },
        datePrecisionField(),
      ],
    },
    {
      name: 'sourceEntries',
      type: 'relationship',
      relationTo: 'entries',
      hasMany: true,
      hooks: { beforeChange: [requireLiveEntries] },
    },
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
      name: 'importRef',
      type: 'text',
      unique: true,
      index: true,
      access: { ...adminOnlyField, read: isAdminUserField },
      admin: { position: 'sidebar', readOnly: true },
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
