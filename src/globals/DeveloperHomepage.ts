import type { GlobalConfig } from 'payload'
import { globalAccess } from '../access'
import { validateLink } from '../fields/links'
import { seo } from '../fields/seo'

export const DeveloperHomepage: GlobalConfig = {
  slug: 'developerHomepage',
  label: 'Developer homepage',
  admin: { group: 'Portfolio' },
  access: globalAccess,
  versions: { drafts: true, max: 30 },
  fields: [
    { name: 'headline', type: 'text', required: true },
    { name: 'introduction', type: 'textarea', required: true },
    {
      name: 'primaryAction',
      type: 'group',
      fields: [
        { name: 'label', type: 'text', required: true, defaultValue: 'Start a project' },
        {
          name: 'href',
          type: 'text',
          required: true,
          defaultValue: '/#contact',
          validate: validateLink,
        },
      ],
    },
    {
      name: 'selectedProjects',
      type: 'relationship',
      relationTo: 'projects',
      hasMany: true,
      admin: {
        description:
          'Order projects deliberately. Public reads never include draft project content.',
      },
    },
    {
      name: 'services',
      type: 'array',
      fields: [
        { name: 'title', type: 'text', required: true },
        { name: 'description', type: 'textarea', required: true },
      ],
    },
    {
      name: 'experience',
      type: 'array',
      fields: [
        { name: 'company', type: 'text', required: true },
        { name: 'role', type: 'text', required: true },
        { name: 'period', type: 'text' },
        { name: 'summary', type: 'textarea' },
      ],
    },
    {
      name: 'availability',
      type: 'text',
      admin: { description: 'Only publish availability you can maintain.' },
    },
    { name: 'contactIntroduction', type: 'textarea' },
    seo,
  ],
}
