import type { Payload } from 'payload'

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=',
  'base64',
)

const paragraph = (value: string) => ({
  type: 'paragraph',
  version: 1,
  format: '',
  indent: 0,
  direction: 'ltr',
  children: [{ type: 'text', version: 1, text: value, format: 0, detail: 0, mode: 'normal', style: '' }],
})

export const placeholderSlugs = ['placeholder-project-one', 'placeholder-project-two']

/**
 * Local development content only. Everything is labelled PLACEHOLDER, contains no real client
 * names or claims, and is skipped when a project already exists.
 */
export async function seedPlaceholderContent(payload: Payload) {
  const existing = await payload.find({
    collection: 'projects',
    where: { slug: { in: placeholderSlugs } },
    limit: placeholderSlugs.length,
    depth: 0,
  })
  if (existing.totalDocs === placeholderSlugs.length) return { created: 0 }

  const cover = await payload.create({
    collection: 'media',
    data: { alt: 'PLACEHOLDER cover image' },
    file: { name: 'placeholder-cover.png', mimetype: 'image/png', size: png.length, data: png },
  })

  const ids: (number | string)[] = []
  for (const [index, slug] of placeholderSlugs.entries()) {
    const found = existing.docs.find((doc) => doc.slug === slug)
    if (found) {
      ids.push(found.id)
      continue
    }
    const doc = await payload.create({
      collection: 'projects',
      data: {
        title: `PLACEHOLDER project ${index + 1}`,
        slug,
        summary: 'PLACEHOLDER summary. Replace with a real problem and result.',
        role: 'PLACEHOLDER role',
        engagement: 'freelance',
        year: 2026,
        cover: cover.id,
        services: [{ name: 'PLACEHOLDER service' }],
        technologies: [{ name: 'Next.js' }, { name: 'Payload' }],
        outcomes: [{ statement: 'PLACEHOLDER outcome. Never publish invented figures.' }],
        body: {
          root: {
            type: 'root',
            format: '',
            direction: 'ltr',
            indent: 0,
            version: 1,
            children: [paragraph('PLACEHOLDER story text.')],
          },
        },
        _status: 'published',
      },
    })
    ids.push(doc.id)
  }

  await payload.updateGlobal({
    slug: 'developerHomepage',
    data: {
      headline: 'PLACEHOLDER headline',
      introduction: 'PLACEHOLDER introduction.',
      selectedProjects: ids as number[],
      services: [{ title: 'PLACEHOLDER service', description: 'PLACEHOLDER description.' }],
      _status: 'published',
    },
  })
  await payload.updateGlobal({
    slug: 'profile',
    data: { name: 'Salah Mohsen', _status: 'published' },
  })
  return { created: placeholderSlugs.length - existing.totalDocs }
}
