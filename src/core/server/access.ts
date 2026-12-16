import type { Access, CollectionConfig } from 'payload'

const anyone: Access = () => true

/** Signed-in `users` only; API-key `agents` and every other auth collection are refused. */
export const isAdminUser: Access = ({ req }) => req.user?.collection === 'users'

const isUserOrAgent: Access = ({ req }) =>
  req.user?.collection === 'users' || req.user?.collection === 'agents'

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

/** `users` and `agents` can read; only `users` can change documents. */
export const archiveReadOnlyForAgents = {
  ...privateAccess,
  read: isUserOrAgent,
} satisfies CollectionConfig['access']

/** `users` and `agents` can read and create; only `users` can update or delete documents. */
export const archiveCreateForAgents = {
  ...archiveReadOnlyForAgents,
  create: isUserOrAgent,
} satisfies CollectionConfig['access']
