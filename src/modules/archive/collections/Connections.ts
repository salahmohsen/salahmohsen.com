import {
  ValidationError,
  type CollectionBeforeValidateHook,
  type CollectionConfig,
  type PayloadRequest,
} from 'payload'

import { archiveReadOnlyForAgents } from '@/core/server/access'

import { connectionTypes } from '../model/archive-options'
import { archiveContext, bidi, engineField, ownerBacklink } from './fields'

type ClaimId = string | number

const claimId = (value: unknown) => {
  const id = typeof value === 'object' && value !== null && 'id' in value ? value.id : value
  return typeof id === 'string' || typeof id === 'number' ? id : undefined
}

const hasSelfVoice = async (req: PayloadRequest, id: ClaimId) => {
  const { totalDocs } = await req.payload.find({
    collection: 'mentions',
    where: { and: [{ claim: { equals: id } }, { voiceType: { equals: 'self' } }] },
    limit: 1,
    depth: 0,
    overrideAccess: true,
    req,
  })
  return totalDocs > 0
}

const rejectInvalidConnection: CollectionBeforeValidateHook = async ({
  data,
  operation,
  originalDoc,
  req,
}) => {
  const merged = { ...originalDoc, ...data }
  const changedRelation =
    operation === 'create' ||
    (['type', 'sourceClaim', 'targetClaim'] as const).some((key) => {
      const next = claimId(data?.[key])
      return next !== undefined && String(next) !== String(claimId(originalDoc?.[key]))
    })
  const sourceId = claimId(merged.sourceClaim)
  const targetId = claimId(merged.targetClaim)
  if (sourceId === undefined || targetId === undefined) return data
  const reject = (path: string, message: string) =>
    new ValidationError({ collection: 'connections', errors: [{ path, message }], req })
  if (String(sourceId) === String(targetId)) {
    throw reject('targetClaim', 'A claim cannot connect to itself.')
  }
  if (merged.type === 'evolves-from' && changedRelation) {
    const voiced = await Promise.all([hasSelfVoice(req, sourceId), hasSelfVoice(req, targetId)])
    if (voiced.includes(false)) {
      throw reject('type', 'Evolves-from needs a self-voiced mention on both claims.')
    }
  }
  return data
}

export const Connections = {
  slug: 'connections',
  access: archiveReadOnlyForAgents,
  admin: {
    group: 'Engine',
    useAsTitle: 'type',
    defaultColumns: ['sourceClaim', 'type', 'targetClaim', 'origin', 'status'],
  },
  enableQueryPresets: true,
  hooks: { beforeValidate: [rejectInvalidConnection] },
  versions: false,
  fields: [
    archiveContext(),
    {
      type: 'row',
      fields: [
        { name: 'sourceClaim', type: 'relationship', relationTo: 'claims', required: true },
        {
          name: 'type',
          type: 'select',
          required: true,
          options: [...connectionTypes],
        },
        { name: 'targetClaim', type: 'relationship', relationTo: 'claims', required: true },
      ],
    },
    { name: 'rationale', type: 'textarea', admin: bidi },
    { name: 'qualification', type: 'textarea', admin: bidi },
    engineField(),
    ownerBacklink('inquiries', 'connections'),
    {
      name: 'origin',
      type: 'select',
      options: ['intra-entry', 'cross-entry', 'manual'],
      defaultValue: 'cross-entry',
      admin: { position: 'sidebar' },
    },
    {
      name: 'status',
      type: 'select',
      options: ['proposed', 'confirmed', 'dismissed'],
      defaultValue: 'proposed',
      admin: { position: 'sidebar' },
    },
  ],
} satisfies CollectionConfig
