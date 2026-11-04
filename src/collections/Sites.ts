import type { CollectionConfig } from 'payload'
import { ValidationError } from 'payload'
import { editorialAccess } from '../access'
import { validateLink } from '../fields/links'
import { seo } from '../fields/seo'

export const Sites: CollectionConfig = {
  slug: 'sites',
  admin: {
    useAsTitle: 'name',
    group: 'Site',
    defaultColumns: ['name', 'key', 'enabled', '_status'],
  },
  access: {
    ...editorialAccess,
    read: ({ req }) =>
      req.user
        ? true
        : { and: [{ _status: { equals: 'published' } }, { enabled: { equals: true } }] },
  },
  versions: { drafts: true, maxPerDoc: 20 },
  hooks: {
    beforeChange: [
      ({ data, originalDoc, req }) => {
        const doc = { ...originalDoc, ...data }
        if (doc._status === 'published' && doc.enabled && !doc.domain) {
          throw new ValidationError({
            req,
            errors: [
              {
                path: 'domain',
                message: 'An enabled website needs its canonical domain before publishing.',
              },
            ],
          })
        }
        return data
      },
    ],
  },
  fields: [
    {
      name: 'key',
      type: 'select',
      required: true,
      unique: true,
      options: ['developer', 'personal', 'photography'],
      access: { update: () => false },
      admin: {
        description: 'Permanent website identity. Publishing does not configure DNS or routing.',
      },
    },
    { name: 'name', type: 'text', required: true },
    { name: 'enabled', type: 'checkbox', defaultValue: false },
    {
      name: 'domain',
      type: 'text',
      validate: (value: string | undefined) =>
        !value ||
        /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i.test(value) ||
        'Use a hostname without a protocol, path, or port.',
    },
    {
      name: 'navigation',
      type: 'array',
      fields: [
        { name: 'label', type: 'text', required: true },
        { name: 'href', type: 'text', required: true, validate: validateLink },
      ],
    },
    seo,
  ],
}
