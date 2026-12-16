import type { Access, CollectionConfig } from 'payload'

const anyone: Access = () => true
const isUser: Access = ({ req }) => req.user?.collection === 'users'

/** Only `users` can read or change documents; API-key `agents` and every other auth collection are refused. */
export const privateAccess = {
  create: isUser,
  read: isUser,
  update: isUser,
  delete: isUser,
} satisfies CollectionConfig['access']

/** Anyone can read; only `users` can change documents. */
export const publicReadAccess = {
  ...privateAccess,
  read: anyone,
} satisfies CollectionConfig['access']
