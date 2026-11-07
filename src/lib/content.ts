import 'server-only'

import config from '@payload-config'
import { draftMode } from 'next/headers'
import { getPayload } from 'payload'
import type { DeveloperHomepage, Profile, Project, Site } from '@/payload-types'

export type PublicProject = Omit<Project, 'editorialNotes'>
type ReadOptions = { draft?: boolean }

export async function getHomepage(options: ReadOptions = {}): Promise<DeveloperHomepage> {
  const payload = await getPayload({ config })
  return payload.findGlobal({
    slug: 'developerHomepage',
    depth: 2,
    overrideAccess: false,
    draft: options.draft ?? (await draftMode()).isEnabled,
  })
}

export async function getProfile(): Promise<Profile> {
  const payload = await getPayload({ config })
  return payload.findGlobal({ slug: 'profile', depth: 2, overrideAccess: false })
}

export async function getPublishedProjects(): Promise<PublicProject[]> {
  const payload = await getPayload({ config })
  const { docs } = await payload.find({
    collection: 'projects',
    overrideAccess: false,
    draft: false,
    depth: 2,
    pagination: false,
    sort: '-year',
    where: { _status: { equals: 'published' } },
    select: { editorialNotes: false },
  })
  return docs
}

export async function getProjectBySlug(
  slug: string,
  options: ReadOptions = {},
): Promise<PublicProject | null> {
  const payload = await getPayload({ config })
  const draft = options.draft ?? (await draftMode()).isEnabled
  const { docs } = await payload.find({
    collection: 'projects',
    overrideAccess: false,
    draft,
    depth: 2,
    limit: 1,
    where: { slug: { equals: slug } },
    select: { editorialNotes: false },
  })
  // Draft queries can filter out the published version when a newer draft exists.
  if (!docs[0] && draft) return getProjectBySlug(slug, { draft: false })
  return docs[0] ?? null
}

export async function getSiteNavigation(): Promise<NonNullable<Site['navigation']>> {
  const payload = await getPayload({ config })
  const { docs } = await payload.find({
    collection: 'sites',
    overrideAccess: false,
    draft: false,
    limit: 1,
    where: {
      and: [
        { key: { equals: 'developer' } },
        { _status: { equals: 'published' } },
        { enabled: { equals: true } },
      ],
    },
  })
  return docs[0]?.navigation ?? []
}
