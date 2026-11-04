import type { GroupField } from 'payload'
import { imageTypes, mediaField } from './media'

export const seo: GroupField = {
  name: 'seo',
  label: 'Search and sharing',
  type: 'group',
  fields: [
    { name: 'title', type: 'text' },
    { name: 'description', type: 'textarea' },
    mediaField('image', 'Share image', imageTypes),
  ],
}
