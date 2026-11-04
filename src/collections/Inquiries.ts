import type { CollectionConfig } from 'payload'
import { authenticated } from '../access'

export const Inquiries: CollectionConfig = {
  slug: 'inquiries',
  admin: {
    useAsTitle: 'name',
    group: 'Business',
    defaultColumns: ['name', 'email', 'status', 'createdAt'],
  },
  access: {
    create: authenticated,
    read: authenticated,
    update: authenticated,
    delete: authenticated,
  },
  fields: [
    { name: 'name', type: 'text', required: true },
    { name: 'email', type: 'email', required: true },
    { name: 'message', type: 'textarea', required: true },
    { name: 'company', type: 'text' },
    { name: 'service', type: 'text' },
    { name: 'timing', type: 'text' },
    { name: 'budget', type: 'text' },
    { name: 'sourceSite', type: 'relationship', relationTo: 'sites' },
    { name: 'sourceProject', type: 'relationship', relationTo: 'projects' },
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'new',
      options: ['new', 'contacted', 'qualified', 'closed', 'spam'],
    },
    { name: 'notes', type: 'textarea' },
  ],
}
