import type { CollectionConfig } from 'payload'
import { editorialAccess, privateField } from '../access'
import { validateProjectPublication } from '../blocks/FeatureVideo'
import { validateURL } from '../fields/links'
import { imageTypes, mediaField, videoTypes } from '../fields/media'
import { seo } from '../fields/seo'
import { projectEditor } from '../lexical/projectEditor'

export const Projects: CollectionConfig = {
  slug: 'projects',
  admin: {
    useAsTitle: 'title',
    group: 'Portfolio',
    defaultColumns: ['title', 'year', '_status'],
    preview: (doc) =>
      doc?.slug ? `/preview?collection=projects&slug=${encodeURIComponent(String(doc.slug))}` : null,
  },
  access: editorialAccess,
  versions: { drafts: true, maxPerDoc: 30 },
  hooks: { beforeChange: [validateProjectPublication] },
  fields: [
    { name: 'title', type: 'text', required: true },
    {
      name: 'slug',
      type: 'text',
      required: true,
      unique: true,
      validate: (value: string | undefined) =>
        !value ||
        /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) ||
        'Use lowercase words separated by hyphens.',
    },
    { name: 'summary', type: 'textarea', required: true },
    { name: 'client', type: 'text' },
    {
      name: 'engagement',
      type: 'select',
      required: true,
      options: ['freelance', 'employment', 'collaboration', 'personal'],
    },
    { name: 'role', type: 'text', required: true },
    { name: 'collaborators', type: 'textarea' },
    { name: 'year', type: 'number', min: 2000, max: 2100 },
    mediaField('cover', 'Cover image', imageTypes, true),
    mediaField('previewVideo', 'Preview video', videoTypes),
    { name: 'services', type: 'array', fields: [{ name: 'name', type: 'text', required: true }] },
    {
      name: 'technologies',
      type: 'array',
      fields: [{ name: 'name', type: 'text', required: true }],
    },
    {
      name: 'outcomes',
      type: 'array',
      fields: [{ name: 'statement', type: 'textarea', required: true }],
    },
    { name: 'liveURL', type: 'text', validate: validateURL },
    { name: 'repositoryURL', type: 'text', validate: validateURL },
    { name: 'body', type: 'richText', required: true, editor: projectEditor },
    {
      name: 'editorialNotes',
      type: 'textarea',
      access: { read: privateField },
      admin: {
        description: 'Private approval records and evidence. Never returned to public readers.',
      },
    },
    seo,
  ],
}
