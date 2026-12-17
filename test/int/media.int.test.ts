import { randomUUID } from 'node:crypto'
import { editorConfigFactory } from '@payloadcms/richtext-lexical'
import sharp from 'sharp'
import { getPayload, handleEndpoints, type Payload, type SanitizedConfig } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import config from '@/payload.config'
import { plainTextToLexical } from '@/modules/archive/model/entry-text'
import { timelineBundleSchema, timelinePlan } from '@/modules/archive/model/timeline-bundle'
import { runImport } from '@/modules/archive/server/archive-import'

const password = randomUUID()
const email = `media-${randomUUID()}@example.com`
const raster = { width: 2400, height: 1600, channels: 3, background: '#cc3333' } as const

const asFile = (data: Buffer, mimetype: string, name: string) => ({
  data,
  mimetype,
  name,
  size: data.length,
})

describe('media storage', () => {
  let payload: Payload
  let sanitized: SanitizedConfig
  let token: string
  const mediaIds: number[] = []
  const privateIds: number[] = []

  const fetchFile = (filename: string, authenticated: boolean) =>
    handleEndpoints({
      config: sanitized,
      request: new Request(`http://localhost/api/private-media/file/${filename}`, {
        headers: authenticated ? { Authorization: `JWT ${token}` } : {},
      }),
    })

  const createMedia = async (data: Buffer, mimetype: string, name: string) => {
    const doc = await payload.create({
      collection: 'media',
      data: { alt: 'test' },
      file: asFile(data, mimetype, name),
      overrideAccess: true,
    })
    mediaIds.push(doc.id)
    return doc
  }

  const createPrivate = async (data: Buffer, mimetype: string, name: string) => {
    const doc = await payload.create({
      collection: 'private-media',
      data: {},
      file: asFile(data, mimetype, name),
      overrideAccess: true,
    })
    privateIds.push(doc.id)
    return doc
  }

  beforeAll(async () => {
    sanitized = await config
    payload = await getPayload({ config: sanitized })
    await payload.create({
      collection: 'users',
      data: { email, password },
      overrideAccess: true,
    })
    const login = await payload.login({ collection: 'users', data: { email, password } })
    token = login.token ?? ''
  })

  afterAll(async () => {
    for (const id of mediaIds) {
      await payload.delete({ collection: 'media', id, overrideAccess: true })
    }
    for (const id of privateIds) {
      await payload.delete({ collection: 'private-media', id, overrideAccess: true })
    }
    await payload.delete({
      collection: 'users',
      where: { email: { equals: email } },
      overrideAccess: true,
    })
  })

  it('generates thumbnail, card and hero WebP variants for a raster upload', async () => {
    const jpeg = await sharp({ create: raster }).jpeg().toBuffer()
    const doc = await createMedia(jpeg, 'image/jpeg', 'photo.jpg')

    expect(doc.variants?.thumbnail?.mimeType).toBe('image/webp')
    expect(doc.variants?.card?.mimeType).toBe('image/webp')
    expect(doc.variants?.hero?.mimeType).toBe('image/webp')
    expect(doc.variants?.thumbnail?.width).toBe(400)
    expect(doc.variants?.card?.width).toBe(768)
    expect(doc.variants?.hero?.width).toBe(1920)
    expect(doc.thumbnailURL).toMatch(/photo-400x300\.webp$/)
    expect(doc.thumbnailURL).toBe(doc.variants?.thumbnail?.url)
  })

  it('rejects SVG on media and private-media', async () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>')

    const invalidFile = { name: 'ValidationError', data: { errors: [{ path: 'file' }] } }

    await expect(createMedia(svg, 'image/svg+xml', 'vector.svg')).rejects.toMatchObject(invalidFile)
    await expect(createPrivate(svg, 'image/svg+xml', 'vector.svg')).rejects.toMatchObject(
      invalidFile,
    )
  })

  it('stores a WebP in private-media byte for byte, without variants', async () => {
    const webp = await sharp({ create: raster }).webp({ quality: 50 }).toBuffer()
    const doc = await createPrivate(webp, 'image/webp', 'scan.webp')

    expect(doc).not.toHaveProperty('variants')
    const response = await fetchFile(doc.filename ?? '', true)
    expect(response.status).toBe(200)
    expect(Buffer.from(await response.arrayBuffer()).equals(webp)).toBe(true)
  })

  it('accepts PDF and plain text in private-media', async () => {
    const pdf = await createPrivate(
      Buffer.from('%PDF-1.4\nxref\n0 0\ntrailer\n<<>>\nstartxref\n9\n%%EOF\n'),
      'application/pdf',
      'doc.pdf',
    )
    const text = await createPrivate(Buffer.from('hello'), 'text/plain', 'notes.txt')

    expect(pdf.mimeType).toBe('application/pdf')
    expect(text.mimeType).toBe('text/plain')
  })

  const entryWithUpload = (relationTo: 'media' | 'private-media', value: number) => {
    const body = plainTextToLexical('Keep this text')
    const upload = { type: 'upload', version: 3, relationTo, value, fields: {} }
    return payload.create({
      collection: 'entries',
      overrideAccess: true,
      depth: 0,
      data: {
        title: 'Entry with a file',
        kind: 'diary',
        body: { root: { ...body.root, children: [...body.root.children, upload] } } as never,
      },
    })
  }

  it.each(['root', 'nested'])(
    'protects a %s private upload during preview and apply',
    async (position) => {
      const tag = `diary-${randomUUID()}`
      const file = await createPrivate(Buffer.from('private'), 'text/plain', 'keep.txt')
      const entry = {
        title: 'Synthetic diary',
        importRef: tag,
        kind: 'diary',
        language: 'en',
        bodyMarkdown: 'Original',
        datePrecision: 'exact',
        occurredAt: '1901-01-01',
        writtenAt: null,
        subjectPeopleNames: [],
        correspondence: null,
      }
      const plan = (entries: (typeof entry)[]) =>
        timelinePlan(
          timelineBundleSchema.parse({
            version: 1,
            generatedAt: '1901-01-01T00:00:00Z',
            entries,
            chapters: [],
            lifeEvents: [],
          }),
        )
      const where = { 'processing.importRef': { contains: tag } }
      const options = { collection: 'entries', overrideAccess: true, depth: 0 } as const
      const read = async () => (await payload.find({ ...options, where, trash: true })).docs
      try {
        await runImport(payload, plan([entry]), true)
        const [original] = await read()
        const root = original!.body!.root
        const upload = {
          type: 'upload',
          version: 3,
          relationTo: 'private-media',
          value: file.id,
          fields: {},
        }
        const node =
          position === 'root' ? upload : { type: 'quote', version: 1, children: [upload] }
        await payload.update({
          ...options,
          id: original!.id,
          data: {
            body: { root: { ...root, children: [...root.children, node] } } as never,
          },
        })
        const before = await read()
        expect(JSON.stringify(before[0]!.body)).toContain('private-media')
        const next = plan([{ ...entry, importRef: tag + '-new' }, entry])
        for (const apply of [false, true]) {
          await expect(runImport(payload, next, apply)).rejects.toThrow('private upload')
          expect(await read()).toEqual(before)
        }
      } finally {
        await payload.delete({ ...options, where, trash: true })
      }
    },
  )

  it('limits the entry picker, paste and drop to private uploads and rejects public nodes', async () => {
    const field = payload.collections.entries.config.flattenedFields.find(
      ({ name }) => name === 'body',
    )
    if (field?.type !== 'richText') throw new Error('Missing entry editor')
    const upload = editorConfigFactory.fromField({ field }).resolvedFeatureMap.get('upload')
    expect(upload?.clientFeatureProps).toMatchObject({ enabledCollectionSlugs: ['private-media'] })
    expect(upload?.sanitizedServerFeatureProps).toMatchObject({
      enabledCollectionSlugs: ['private-media'],
    })
    const publicFile = await createMedia(
      await sharp({ create: raster }).png().toBuffer(),
      'image/png',
      'public.png',
    )
    await expect(entryWithUpload('media', publicFile.id)).rejects.toMatchObject({
      name: 'ValidationError',
      data: { errors: [expect.objectContaining({ path: 'body' })] },
    })
  })

  it('keeps surrounding text when a private file disappears at any read depth', async () => {
    const file = await createPrivate(Buffer.from('fixture'), 'text/plain', 'entry.txt')
    const entry = await entryWithUpload('private-media', file.id)
    try {
      expect(entry.body?.root.children).toHaveLength(2)
      await payload.delete({ collection: 'private-media', id: file.id, overrideAccess: true })
      privateIds.splice(privateIds.indexOf(file.id), 1)
      for (const depth of [0, 2]) {
        const saved = await payload.findByID({
          collection: 'entries',
          id: entry.id,
          depth,
          overrideAccess: true,
        })
        expect(saved.body?.root.children.map((child) => child.type)).toEqual(['paragraph'])
        expect(saved.bodyText).toBe('Keep this text')
      }
    } finally {
      await payload.delete({
        collection: 'entries',
        id: entry.id,
        trash: true,
        overrideAccess: true,
      })
    }
  })

  it('denies anonymous reads of private-media', async () => {
    const doc = await createPrivate(Buffer.from('secret'), 'text/plain', 'secret.txt')

    await expect(
      payload.findByID({ collection: 'private-media', id: doc.id, overrideAccess: false }),
    ).rejects.toThrow()
    expect((await fetchFile(doc.filename ?? '', false)).status).toBe(403)
  })

  it('serves private-media files to signed-in users with no-store caching', async () => {
    const doc = await createPrivate(Buffer.from('visible'), 'text/plain', 'visible.txt')
    const response = await fetchFile(doc.filename ?? '', true)

    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('private, no-store')
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(await response.text()).toBe('visible')
  })
})
