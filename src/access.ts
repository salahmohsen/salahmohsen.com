import type { Access, FieldAccess, PayloadRequest } from 'payload'

export const authenticated = ({ req }: { req: PayloadRequest }) => Boolean(req.user)
export const privateField: FieldAccess = ({ req }) => Boolean(req.user)
export const published: Access = ({ req }) =>
  req.user ? true : { _status: { equals: 'published' } }

export const editorialAccess = {
  create: authenticated,
  read: published,
  update: authenticated,
  delete: authenticated,
  readVersions: authenticated,
}

export const globalAccess = {
  read: published,
  update: authenticated,
  readVersions: authenticated,
}
