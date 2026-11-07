import type { Metadata } from 'next'
import type { Project } from '@/payload-types'

export function buildMetadata({
  seo,
  fallbackTitle,
  fallbackDescription,
  path,
}: {
  seo?: Project['seo']
  fallbackTitle: string
  fallbackDescription?: string
  path: string
}): Metadata {
  const base = process.env.SITE_URL || 'https://salahmohsen.com'
  const title = seo?.title || fallbackTitle
  const description = seo?.description || fallbackDescription
  const canonical = new URL(path, base).toString()
  const image = seo?.image && typeof seo.image === 'object' ? seo.image : null
  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      title,
      description,
      url: canonical,
      ...(image?.url
        ? { images: [{ url: new URL(image.url, base).toString(), alt: image.alt }] }
        : {}),
    },
  }
}
