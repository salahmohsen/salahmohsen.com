import type { Block, CollectionBeforeChangeHook, PayloadRequest } from 'payload'
import { ValidationError } from 'payload'
import { imageTypes, matchesMediaType, mediaField, videoTypes } from '../fields/media'

export const FeatureVideo: Block = {
  slug: 'featureVideo',
  interfaceName: 'FeatureVideoBlock',
  labels: { singular: 'Feature video', plural: 'Feature videos' },
  fields: [
    { name: 'title', type: 'text', required: true },
    { name: 'explanation', type: 'textarea', required: true },
    mediaField('video', 'Video', videoTypes, true),
    mediaField('poster', 'Poster image', imageTypes, true),
    mediaField('mobileVideo', 'Mobile video', videoTypes),
    {
      name: 'playback',
      type: 'select',
      required: true,
      defaultValue: 'autoplayWhenVisible',
      options: [
        { label: 'Autoplay when visible', value: 'autoplayWhenVisible' },
        { label: 'Play on request', value: 'clickToPlay' },
      ],
      admin: { description: 'Autoplay must be muted and respect reduced motion and manual pause.' },
    },
    { name: 'loop', type: 'checkbox', defaultValue: true },
    {
      name: 'transcript',
      type: 'textarea',
      admin: { description: 'Include speech and important visual details.' },
    },
    {
      name: 'presentation',
      type: 'select',
      defaultValue: 'plain',
      options: ['plain', 'browser', 'device'],
    },
  ],
}

async function validateVideos(value: unknown, req: PayloadRequest): Promise<void> {
  if (!value || typeof value !== 'object') return
  if (Array.isArray(value)) {
    for (const child of value) await validateVideos(child, req)
    return
  }
  if ('fields' in value && value.fields && typeof value.fields === 'object') {
    const fields = value.fields
    if ('blockType' in fields && fields.blockType === 'featureVideo') {
      const valid =
        'title' in fields &&
        typeof fields.title === 'string' &&
        fields.title.trim() &&
        'explanation' in fields &&
        typeof fields.explanation === 'string' &&
        fields.explanation.trim() &&
        'video' in fields &&
        (await matchesMediaType(fields.video, videoTypes, req)) &&
        'poster' in fields &&
        (await matchesMediaType(fields.poster, imageTypes, req))
      if (!valid) {
        throw new ValidationError({
          req,
          errors: [
            {
              path: 'body',
              message:
                'Every feature video needs a title, explanation, video, and poster before publishing.',
            },
          ],
        })
      }
    }
  }
  for (const child of Object.values(value)) await validateVideos(child, req)
}

export const validateProjectPublication: CollectionBeforeChangeHook = async ({
  data,
  originalDoc,
  req,
}) => {
  if ((data._status ?? originalDoc?._status) === 'published') {
    await validateVideos(data.body ?? originalDoc?.body, req)
  }
  return data
}
