import { randomUUID } from 'node:crypto'
import { createLocalReq, getPayload, type Payload } from 'payload'
import { sql } from '@payloadcms/db-d1-sqlite'
import config from '@/payload.config'
import { migrations } from '@/migrations'
import type { Media, Project, User } from '@/payload-types'
import { submitInquiry } from '@/lib/inquiry'
import { seedPlaceholderContent } from '@/seed/placeholder'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

let payload: Payload
let owner: User
let poster: Media
let video: Media

const body = (fields?: Record<string, unknown>): Project['body'] => ({
  root: {
    type: 'root',
    format: '',
    direction: 'ltr',
    indent: 0,
    version: 1,
    children: fields
      ? [{ type: 'block', version: 2, format: '', fields }]
      : [
          {
            type: 'paragraph',
            version: 1,
            format: '',
            indent: 0,
            direction: 'ltr',
            children: [
              {
                type: 'text',
                version: 1,
                text: 'The project story.',
                format: 0,
                detail: 0,
                mode: 'normal',
                style: '',
              },
            ],
          },
        ],
  },
})
const project = () => ({
  title: 'A real project',
  slug: `project-${randomUUID()}`,
  summary: 'A client problem and result.',
  role: 'Frontend engineer',
  engagement: 'freelance' as const,
  cover: poster.id,
  body: body(),
})

beforeAll(async () => {
  if (process.env.CLOUDFLARE_ENV !== 'local') throw new Error('Run with CLOUDFLARE_ENV=local.')
  payload = await getPayload({ config })
  const req = await createLocalReq({}, payload)
  await migrations[0].up({ db: payload.db.drizzle, payload, req })
  await payload.db.drizzle.run(
    sql`INSERT INTO media (id, alt, filename, mime_type) VALUES (1000, 'Legacy image', 'legacy.png', 'image/png')`,
  )
  await payload.db.drizzle.run(sql`INSERT INTO payload_locked_documents (id) VALUES (1000)`)
  await payload.db.drizzle.run(
    sql`INSERT INTO payload_locked_documents_rels (parent_id, path, media_id) VALUES (1000, 'document', 1000)`,
  )
  await migrations[1].up({ db: payload.db.drizzle, payload, req })
  owner = await payload.create({
    collection: 'users',
    data: { email: 'owner@example.invalid', password: randomUUID() },
  })
  const image = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
    'base64',
  )
  poster = await payload.create({
    collection: 'media',
    data: { alt: 'A product screenshot' },
    file: { name: 'poster.png', mimetype: 'image/png', size: image.length, data: image },
  })
  const clip = Buffer.from('00000018667479706d703432000000006d70343269736f6d', 'hex')
  video = await payload.create({
    collection: 'media',
    data: { alt: 'A short feature demonstration' },
    file: { name: 'feature.mp4', mimetype: 'video/mp4', size: clip.length, data: clip },
  })
}, 60000)

afterAll(async () => {
  await payload?.destroy()
})

describe('content access and publishing', () => {
  it('preserves original media through the migration', async () => {
    const legacy = await payload.findByID({ collection: 'media', id: 1000 })
    expect(legacy.alt).toBe('Legacy image')
    expect(legacy.filename).toBe('legacy.png')
    expect(legacy.caption).toBeNull()
    expect(
      await payload.db.drizzle.all(
        sql`SELECT media_id FROM payload_locked_documents_rels WHERE parent_id = 1000`,
      ),
    ).toEqual([{ media_id: 1000 }])
  })

  it('hides draft projects even when draft reads are requested', async () => {
    const draft = await payload.create({
      collection: 'projects',
      data: { title: 'Private draft', slug: `draft-${randomUUID()}` },
      draft: true,
    })
    const result = await payload.find({
      collection: 'projects',
      overrideAccess: false,
      draft: true,
      where: { id: { equals: draft.id } },
    })
    expect(result.docs).toEqual([])
  })

  it('excludes private notes and newer drafts from public projects', async () => {
    const saved = await payload.create({
      collection: 'projects',
      data: { ...project(), editorialNotes: 'Private client approval', _status: 'published' },
    })
    await payload.update({
      collection: 'projects',
      id: saved.id,
      data: { title: 'Unannounced replacement', _status: 'draft' },
      draft: true,
    })
    const doc = await payload.findByID({
      collection: 'projects',
      id: saved.id,
      overrideAccess: false,
      draft: true,
    })
    expect(doc.title).toBe('A real project')
    expect(doc.editorialNotes).toBeUndefined()
    expect(
      (
        await payload.findByID({
          collection: 'projects',
          id: saved.id,
          user: owner,
          overrideAccess: false,
          draft: true,
        })
      ).title,
    ).toBe('Unannounced replacement')
  })

  it('rejects anonymous account, media, project, inquiry, and version access', async () => {
    await expect(
      payload.create({
        collection: 'users',
        overrideAccess: false,
        data: { email: 'stranger@example.invalid', password: randomUUID() },
      }),
    ).rejects.toThrow()
    await expect(payload.find({ collection: 'users', overrideAccess: false })).rejects.toThrow()
    await expect(
      payload.create({ collection: 'projects', overrideAccess: false, data: project() }),
    ).rejects.toThrow()
    await expect(
      payload.create({ collection: 'media', overrideAccess: false, data: { alt: 'Blocked' } }),
    ).rejects.toThrow()
    await expect(
      payload.findVersions({ collection: 'projects', overrideAccess: false }),
    ).rejects.toThrow()
    await expect(
      payload.create({
        collection: 'inquiries',
        overrideAccess: false,
        data: {
          name: 'A lead',
          email: 'lead@example.invalid',
          message: 'A project',
          status: 'new',
        },
      }),
    ).rejects.toThrow()
    await expect(payload.find({ collection: 'inquiries', overrideAccess: false })).rejects.toThrow()
  })

  it('allows the owner to manage private leads', async () => {
    const lead = await payload.create({
      collection: 'inquiries',
      user: owner,
      overrideAccess: false,
      data: {
        name: 'A client',
        email: 'client@example.invalid',
        message: 'A new website',
        status: 'new',
      },
    })
    expect(lead.status).toBe('new')
    const updated = await payload.update({
      collection: 'inquiries',
      id: lead.id,
      user: owner,
      overrideAccess: false,
      data: { status: 'qualified' },
    })
    expect(updated.status).toBe('qualified')
  })

  it('exposes only enabled published sites with stable unique identities', async () => {
    const site = await payload.create({
      collection: 'sites',
      data: {
        key: 'developer',
        name: 'Developer',
        enabled: true,
        domain: 'salahmohsen.com',
        _status: 'published',
      },
    })
    await payload.create({
      collection: 'sites',
      data: { key: 'personal', name: 'Personal', enabled: false, _status: 'published' },
    })
    await payload.create({
      collection: 'sites',
      data: { key: 'photography', name: 'Photography', enabled: true },
      draft: true,
    })
    expect(
      (await payload.find({ collection: 'sites', overrideAccess: false, draft: true })).docs.map(
        (doc) => doc.key,
      ),
    ).toEqual(['developer'])
    expect(
      (
        await payload.update({
          collection: 'sites',
          id: site.id,
          user: owner,
          overrideAccess: false,
          data: { key: 'personal' },
        })
      ).key,
    ).toBe('developer')
    await expect(
      payload.create({ collection: 'sites', data: { key: 'developer', name: 'Duplicate' } }),
    ).rejects.toThrow()
  })

  it('refuses unsafe links and incomplete feature videos at publication', async () => {
    await expect(
      payload.updateGlobal({
        slug: 'developerHomepage',
        data: {
          headline: 'Hire me',
          introduction: 'Web products',
          primaryAction: { label: 'Contact', href: 'javascript:alert(1)' },
          _status: 'published',
        },
      }),
    ).rejects.toThrow()
    const draft = await payload.create({
      collection: 'projects',
      data: { ...project(), body: body({ blockType: 'featureVideo', title: 'Work in progress' }) },
      draft: true,
    })
    await expect(
      payload.update({
        collection: 'projects',
        id: draft.id,
        draft: true,
        data: { _status: 'published' },
      }),
    ).rejects.toThrow()
  })

  it('publishes a complete feature video and rejects wrong media types', async () => {
    const fields = {
      blockType: 'featureVideo',
      title: 'CMS editing',
      explanation: 'Editors update projects.',
      video: video.id,
      poster: poster.id,
      playback: 'autoplayWhenVisible',
      loop: true,
    }
    const saved = await payload.create({
      collection: 'projects',
      data: { ...project(), body: body(fields), _status: 'published' },
    })
    expect(saved.body.root.children[0].fields).toMatchObject({
      title: 'CMS editing',
      playback: 'autoplayWhenVisible',
    })
    await expect(
      payload.create({
        collection: 'projects',
        data: { ...project(), body: body({ ...fields, video: poster.id }), _status: 'published' },
      }),
    ).rejects.toThrow()
    await expect(
      payload.create({
        collection: 'projects',
        data: { ...project(), cover: video.id, _status: 'published' },
      }),
    ).rejects.toThrow()
    const invalidDraft = await payload.create({
      collection: 'projects',
      draft: true,
      data: { ...project(), cover: video.id, _status: 'published' },
    })
    expect(invalidDraft._status).toBe('draft')
    await expect(
      payload.update({
        collection: 'projects',
        id: invalidDraft.id,
        data: { _status: 'published' },
      }),
    ).rejects.toThrow()
    expect(video.mimeType).toBe('video/mp4')
    await expect(
      payload.update({ collection: 'media', id: poster.id, data: { alt: '' } }),
    ).rejects.toThrow()
  })

  it('protects unpublished global edits and version history', async () => {
    await payload.updateGlobal({
      slug: 'profile',
      data: { name: 'Salah Mohsen', bio: 'Published biography', _status: 'published' },
    })
    await payload.updateGlobal({
      slug: 'profile',
      draft: true,
      data: { bio: 'Private biography', _status: 'draft' },
    })
    expect(
      (await payload.findGlobal({ slug: 'profile', overrideAccess: false, draft: true })).bio,
    ).toBe('Published biography')
    expect(
      (
        await payload.findGlobal({
          slug: 'profile',
          user: owner,
          overrideAccess: false,
          draft: true,
        })
      ).bio,
    ).toBe('Private biography')
    await expect(
      payload.findGlobalVersions({ slug: 'profile', overrideAccess: false }),
    ).rejects.toThrow()
    await expect(
      payload.updateGlobal({
        slug: 'profile',
        overrideAccess: false,
        data: { name: 'Unauthorized' },
      }),
    ).rejects.toThrow()
  })

  it('does not populate draft projects through a published homepage', async () => {
    const draft = await payload.create({
      collection: 'projects',
      data: { title: 'Confidential project', slug: `private-${randomUUID()}` },
      draft: true,
    })
    await payload.updateGlobal({
      slug: 'developerHomepage',
      data: {
        headline: 'Build with Salah',
        introduction: 'Websites and interfaces',
        selectedProjects: [draft.id],
        _status: 'published',
      },
    })
    await payload.updateGlobal({
      slug: 'developerHomepage',
      data: { headline: 'Private headline', _status: 'draft' },
      draft: true,
    })
    const homepage = await payload.findGlobal({
      slug: 'developerHomepage',
      overrideAccess: false,
      draft: true,
      depth: 2,
    })
    expect(homepage.headline).toBe('Build with Salah')
    expect(JSON.stringify(homepage)).not.toContain('Confidential project')
  })
})

describe('public inquiries', () => {
  const valid = { name: 'Ada', email: 'ada@example.com', message: 'I need a website.' }
  const turnstile = (success: boolean) =>
    vi.fn(async () => Response.json({ success })) as unknown as typeof fetch
  const count = async () => (await payload.count({ collection: 'inquiries' })).totalDocs

  it('stores a valid submission when the spam check passes', async () => {
    const before = await count()
    const result = await submitInquiry(payload, valid, {
      turnstileToken: 't',
      fetch: turnstile(true),
      env: { TURNSTILE_SECRET_KEY: 's' },
    })
    expect(result.status).toBe(200)
    expect(await count()).toBe(before + 1)
  })

  it('rejects invalid input without storing', async () => {
    const before = await count()
    const result = await submitInquiry(payload, { name: '', email: 'nope', message: '' }, {})
    expect(result.status).toBe(400)
    expect(await count()).toBe(before)
  })

  it('rejects failed spam checks and drops honeypot hits silently', async () => {
    const before = await count()
    const failed = await submitInquiry(payload, valid, {
      turnstileToken: 't',
      fetch: turnstile(false),
      env: { TURNSTILE_SECRET_KEY: 's' },
    })
    expect(failed.status).toBe(403)
    const bot = await submitInquiry(payload, { ...valid, website: 'http://spam' }, {})
    expect(bot.status).toBe(200)
    expect(await count()).toBe(before)
  })

  it('fails closed in production without a Turnstile secret', async () => {
    const result = await submitInquiry(payload, valid, { production: true, env: {} })
    expect(result.status).toBe(503)
  })

  it('keeps the inquiry when the notification fails', async () => {
    const before = await count()
    const result = await submitInquiry(payload, valid, {
      turnstileToken: 't',
      fetch: vi.fn(async (url: string | URL | Request) =>
        String(url).includes('resend')
          ? new Response('no', { status: 500 })
          : Response.json({ success: true }),
      ) as unknown as typeof fetch,
      env: {
        TURNSTILE_SECRET_KEY: 's',
        RESEND_API_KEY: 'k',
        INQUIRY_NOTIFY_TO: 'me@example.com',
        INQUIRY_NOTIFY_FROM: 'site@example.com',
      },
    })
    expect(result.status).toBe(200)
    expect(await count()).toBe(before + 1)
  })

  it('links a published project and ignores unknown or draft ones', async () => {
    const published = await payload.create({
      collection: 'projects',
      data: { ...project(), _status: 'published' },
    })
    await submitInquiry(payload, { ...valid, project: published.slug }, {})
    await submitInquiry(payload, { ...valid, project: 'does-not-exist' }, {})
    const { docs } = await payload.find({
      collection: 'inquiries',
      where: { sourceProject: { equals: published.id } },
    })
    expect(docs).toHaveLength(1)
  })
})

describe('placeholder seed', () => {
  it('is idempotent and publishes readable content', async () => {
    await seedPlaceholderContent(payload)
    const again = await seedPlaceholderContent(payload)
    expect(again.created).toBe(0)
    const { docs } = await payload.find({
      collection: 'projects',
      overrideAccess: false,
      where: { slug: { like: 'placeholder-project' } },
    })
    expect(docs).toHaveLength(2)
  })
})

describe('public portfolio content helpers', () => {
  it('omits draft-only projects and editorial notes from lists and slug reads', async () => {
    vi.doMock('server-only', () => ({}))
    const { getProjectBySlug, getPublishedProjects } = await import('@/lib/content')
    const published = await payload.create({
      collection: 'projects',
      data: { ...project(), editorialNotes: 'Confidential approval evidence', _status: 'published' },
    })
    const draft = await payload.create({
      collection: 'projects',
      draft: true,
      data: { ...project(), editorialNotes: 'Draft-only private evidence' },
    })
    await payload.update({
      collection: 'projects',
      id: published.id,
      draft: true,
      data: { title: 'Unreleased replacement title', _status: 'draft' },
    })

    const projects = await getPublishedProjects()
    expect(projects.some((item) => item.id === published.id)).toBe(true)
    expect(projects.some((item) => item.id === draft.id)).toBe(false)
    for (const item of projects) {
      expect(item).not.toHaveProperty('editorialNotes')
      expect(item._status).toBe('published')
    }
    expect(projects.find((item) => item.id === published.id)?.title).toBe(published.title)
    for (const draftMode of [false, true]) {
      const item = await getProjectBySlug(published.slug, { draft: draftMode })
      expect(item?.id).toBe(published.id)
      expect(item?.title).toBe(published.title)
      expect(item).not.toHaveProperty('editorialNotes')
      expect(await getProjectBySlug(draft.slug, { draft: draftMode })).toBeNull()
    }
    expect(await getProjectBySlug(`missing-${randomUUID()}`, { draft: false })).toBeNull()
  })
})
