import { BlocksFeature, lexicalEditor } from '@payloadcms/richtext-lexical'
import { FeatureVideo } from '../blocks/FeatureVideo'
import { imageTypes, mediaField } from '../fields/media'

export const projectEditor = lexicalEditor({
  features: ({ defaultFeatures }) => [
    ...defaultFeatures,
    BlocksFeature({
      blocks: [
        FeatureVideo,
        {
          slug: 'image',
          interfaceName: 'ProjectImageBlock',
          fields: [
            mediaField('image', 'Image', imageTypes, true),
            { name: 'caption', type: 'text' },
          ],
        },
        {
          slug: 'gallery',
          interfaceName: 'ProjectGalleryBlock',
          fields: [
            {
              name: 'images',
              type: 'array',
              minRows: 1,
              required: true,
              fields: [
                mediaField('image', 'Image', imageTypes, true),
                { name: 'caption', type: 'text' },
              ],
            },
          ],
        },
        {
          slug: 'callout',
          interfaceName: 'ProjectCalloutBlock',
          fields: [
            { name: 'title', type: 'text' },
            { name: 'text', type: 'textarea', required: true },
          ],
        },
        {
          slug: 'textMedia',
          interfaceName: 'ProjectTextMediaBlock',
          fields: [
            { name: 'title', type: 'text' },
            { name: 'text', type: 'textarea', required: true },
            mediaField('image', 'Image', imageTypes, true),
          ],
        },
      ],
    }),
  ],
})
