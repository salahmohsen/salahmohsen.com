import type { MetadataRoute } from 'next'
import { getPublishedProjects } from '@/lib/content'

export const dynamic = 'force-dynamic'

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const base = process.env.SITE_URL || 'https://salahmohsen.com'
  const projects = await getPublishedProjects()
  return [
    { url: new URL('/', base).toString() },
    ...projects.map((project) => ({
      url: new URL(`/projects/${project.slug}`, base).toString(),
      lastModified: project.updatedAt,
    })),
  ]
}
