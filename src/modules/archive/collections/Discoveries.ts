import type { CollectionConfig } from 'payload'

const deny = () => false

export const Discoveries = {
  slug: 'discoveries',
  admin: { group: 'Engine', hidden: true },
  access: { create: deny, read: deny, update: deny, delete: deny, readVersions: deny },
  versions: false,
  lockDocuments: false,
  fields: [
    { name: 'revision', type: 'text', required: true, unique: true },
    { name: 'identity', type: 'text', required: true, unique: true },
    { name: 'status', type: 'select', options: ['suggested', 'kept', 'dismissed'], required: true },
    { name: 'proposal', type: 'json', required: true },
  ],
} satisfies CollectionConfig
