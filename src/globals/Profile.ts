import type { GlobalConfig } from 'payload'
import { globalAccess } from '../access'
import { validateURL } from '../fields/links'
import { imageTypes, mediaField } from '../fields/media'

export const Profile: GlobalConfig = {
  slug: 'profile',
  admin: { group: 'Site' },
  access: globalAccess,
  versions: { drafts: true, max: 20 },
  fields: [
    { name: 'name', type: 'text', required: true },
    { name: 'bio', type: 'textarea' },
    mediaField('portrait', 'Portrait image', imageTypes),
    { name: 'email', type: 'email' },
    { name: 'location', type: 'text' },
    { name: 'timeZone', type: 'text' },
    mediaField('resume', 'Resume PDF', ['application/pdf']),
    {
      name: 'socialLinks',
      type: 'array',
      fields: [
        { name: 'label', type: 'text', required: true },
        { name: 'url', type: 'text', required: true, validate: validateURL },
      ],
    },
  ],
}
