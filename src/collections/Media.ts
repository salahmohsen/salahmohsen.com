import type { CollectionConfig } from 'payload'
import { authenticated } from '../access'
import { imageTypes, videoTypes } from '../fields/media'
import { validateURL } from '../fields/links'

export const Media: CollectionConfig = {
  slug: 'media',
  admin: { group: 'Site', useAsTitle: 'filename' },
  access: {
    read: () => true,
    create: authenticated,
    update: authenticated,
    delete: authenticated,
  },
  fields: [
    {
      name: 'alt',
      type: 'text',
      required: true,
      admin: {
        description:
          'Describe the image, video, or document. Put video narration in the feature transcript.',
      },
    },
    { name: 'caption', type: 'textarea' },
    { name: 'credit', type: 'text' },
    { name: 'sourceURL', type: 'text', validate: validateURL },
    {
      name: 'rights',
      type: 'textarea',
      admin: {
        description: 'These files and metadata are public. Keep confidential originals elsewhere.',
      },
    },
    { name: 'durationSeconds', type: 'number', min: 0 },
  ],
  upload: {
    mimeTypes: [...imageTypes, ...videoTypes, 'application/pdf'],
    // These are not supported on Workers yet due to lack of sharp
    crop: false,
    focalPoint: false,
  },
}
