import type { PayloadRequest, UploadField } from 'payload'

export const imageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/gif']
export const videoTypes = ['video/mp4', 'video/webm']

export async function matchesMediaType(value: unknown, types: string[], req: PayloadRequest) {
  const id = typeof value === 'object' && value !== null && 'id' in value ? value.id : value
  if (typeof id !== 'number' && typeof id !== 'string') return false
  const { docs } = await req.payload.find({
    collection: 'media',
    where: { id: { equals: id } },
    depth: 0,
    limit: 1,
    overrideAccess: false,
    req,
  })
  return Boolean(docs[0] && types.includes(docs[0].mimeType))
}

export function mediaField(
  name: string,
  label: string,
  types: string[],
  required = false,
): UploadField {
  return {
    name,
    label,
    type: 'upload',
    relationTo: 'media',
    required,
    filterOptions: { mimeType: { in: types } },
    validate: async (value: unknown, { req }: { req: PayloadRequest }) => {
      if (!value) return true
      return (
        (await matchesMediaType(value, types, req)) ||
        `Choose a valid ${label.toLowerCase()} asset.`
      )
    },
  }
}
