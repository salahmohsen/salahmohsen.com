import type { Access, CollectionConfig, FieldAccess, PayloadRequest } from 'payload'

const anyone: Access = () => true

const isUsersCollection = (req: PayloadRequest) => req.user?.collection === 'users'

/** Signed-in `users` only; API-key `agents` and every other auth collection are refused. */
export const isAdminUser: Access = ({ req }) => isUsersCollection(req)

/** Field access that only `users` pass. */
export const isAdminUserField: FieldAccess = ({ req }) => isUsersCollection(req)

/** Field access that only `users` pass: other callers cannot set or change the field, and a create keeps its default. */
export const adminOnlyField = { create: isAdminUserField, update: isAdminUserField }

export const isArchiveAgent = (req: PayloadRequest) =>
  req.user?.collection === 'agents' && req.user.scopedReader === false

const isUserOrAgent: Access = ({ req }) => isUsersCollection(req) || isArchiveAgent(req)

/** Only `users` can read or change documents; API-key `agents` and every other auth collection are refused. */
export const privateAccess = {
  create: isAdminUser,
  read: isAdminUser,
  readVersions: isAdminUser,
  update: isAdminUser,
  delete: isAdminUser,
} satisfies CollectionConfig['access']

/** Anyone can read; only `users` can change documents. */
export const publicReadAccess = {
  ...privateAccess,
  read: anyone,
} satisfies CollectionConfig['access']

/** Users and unrestricted archive agents can read. Only users can change documents. */
export const archiveReadOnlyForAgents = {
  ...privateAccess,
  read: isUserOrAgent,
} satisfies CollectionConfig['access']

/** Like `archiveReadOnlyForAgents`, but agents never see documents in the Trash; `users` see everything. */
export const archiveTrashHiddenFromAgents = {
  ...archiveReadOnlyForAgents,
  read: ({ req }) => {
    if (isUsersCollection(req)) return true
    if (isArchiveAgent(req)) return { deletedAt: { exists: false } }
    return false
  },
} satisfies CollectionConfig['access']
