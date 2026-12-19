import type { PayloadRequest } from 'payload'
import type { Entry } from '@/payload-types'
import { privateUploads, privateUploadId } from '../model/entry-links'

export const uploadIds = (body: Entry['body']) =>
  body ? privateUploads(body.root).flatMap((node) => privateUploadId(node) ?? []) : []

export const imagesFor = async (req: PayloadRequest, ids: number[]) => {
  if (!ids.length) return []
  const { docs } = await req.payload.find({
    collection: 'private-media',
    where: { id: { in: ids } },
    req,
    overrideAccess: false,
    depth: 0,
    pagination: false,
    select: { filename: true, description: true, mimeType: true },
  })
  const byId = new Map(docs.map((doc) => [doc.id, doc]))
  return [...new Set(ids)].flatMap((id) => {
    const item = byId.get(id)
    return item?.filename && item.mimeType?.startsWith('image/')
      ? [
          {
            id: item.id,
            src: '/api/private-media/file/' + encodeURIComponent(item.filename),
            description: item.description ?? '',
          },
        ]
      : []
  })
}

export async function entryPhotos(req: PayloadRequest, ids: number[]) {
  const photos = new Map<number, string[]>()
  if (!ids.length) return photos
  const { docs } = await req.payload.find({
    collection: 'entries',
    where: { id: { in: ids }, kind: { not_equals: 'correspondence' } },
    req,
    overrideAccess: false,
    pagination: false,
    depth: 0,
    joins: false,
    select: { body: true },
  })
  const entries = docs.map(({ id, body }) => ({ id, uploads: [...new Set(uploadIds(body))] }))
  const images = await imagesFor(
    req,
    entries.flatMap(({ uploads }) => uploads),
  )
  const paths = new Map(images.map(({ id, src }) => [id, src]))
  for (const { id, uploads } of entries) {
    const urls = uploads.flatMap((upload) => paths.get(upload) ?? [])
    if (urls.length) photos.set(id, urls)
  }
  return photos
}
