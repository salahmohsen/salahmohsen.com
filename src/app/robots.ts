import type { MetadataRoute } from 'next'

export default function robots(): MetadataRoute.Robots {
  const base = process.env.SITE_URL || 'https://salahmohsen.com'
  return {
    rules: { userAgent: '*', allow: '/', disallow: ['/admin', '/api', '/preview', '/inquiries'] },
    sitemap: new URL('/sitemap.xml', base).toString(),
  }
}
