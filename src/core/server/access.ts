import type { Access, CollectionConfig } from 'payload'

const anyone: Access = () => true
const signedIn: Access = ({ req }) => Boolean(req.user)

/** Only signed-in users can read or change documents. The default for every collection. */
export const privateAccess = {
  create: signedIn,
  read: signedIn,
  update: signedIn,
  delete: signedIn,
} satisfies CollectionConfig['access']

/** Anyone can read; only signed-in users can change documents. */
export const publicReadAccess = {
  ...privateAccess,
  read: anyone,
} satisfies CollectionConfig['access']
