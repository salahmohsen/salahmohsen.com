import type { Metadata, Viewport } from 'next'
import { Cairo, Geist, Inter, JetBrains_Mono } from 'next/font/google'
import React from 'react'
import { RevealScript } from '@/components/site/RevealScript'
import { SiteFooter } from '@/components/arc/blocks/site-footer/site-footer'
import { SiteHeader } from '@/components/arc/blocks/site-header/site-header'
import { getHomeContent } from '@/lib/home'
import '@/components/arc/foundation.css'
import './site.css'

const display = Geist({ subsets: ['latin'], variable: '--font-geist', display: 'swap' })
const arabic = Cairo({
  subsets: ['arabic', 'latin'],
  variable: '--font-arabic',
  weight: ['400', '600', '800', '900'],
  display: 'swap',
})
const body = Inter({ subsets: ['latin'], variable: '--font-inter', display: 'swap' })
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' })

const brand = {
  name: 'Salah Mohsen',
  href: '/',
  mark: (
    <span lang="ar" dir="rtl" aria-hidden="true">
      ص
    </span>
  ),
}

const base = process.env.SITE_URL || 'https://salahmohsen.com'

export const metadata: Metadata = {
  metadataBase: new URL(base),
  title: { default: 'Salah Mohsen — frontend engineer', template: '%s — Salah Mohsen' },
  description:
    'Salah Mohsen builds websites and product interfaces that teams can grow. Frontend engineer in Cairo for CMS websites, product UIs, and English–Arabic experiences.',
}

export const viewport: Viewport = { themeColor: '#e8ebe6' }

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const home = await getHomeContent()
  return (
    <html lang="en" suppressHydrationWarning className={`${display.variable} ${arabic.variable} ${body.variable} ${mono.variable}`}>
      <body>
        <a className="skip" href="#main">
          Skip to content
        </a>
        <SiteHeader
          brand={brand}
          items={[
            { value: 'work', label: 'Work', href: '/#work' },
            { value: 'services', label: 'Services', href: '/#services' },
            { value: 'about', label: 'About', href: '/#about' },
            { value: 'contact', label: 'Contact', href: '/#contact' },
          ]}
          secondaryAction={null}
          primaryAction={home.primaryAction}
        />
        <main id="main">{children}</main>
        <SiteFooter
          variant="minimal"
          brand={brand}
          tagline={home.profile.location ?? undefined}
          newsletter={null}
          status={null}
          links={[
            ...(home.profile.email ? [{ label: home.profile.email, href: `mailto:${home.profile.email}` }] : []),
            ...(home.profile.resume?.url ? [{ label: 'Résumé (PDF)', href: home.profile.resume.url }] : []),
          ]}
          socials={home.profile.socialLinks.map((link) => ({ label: link.label, href: link.url, external: true }))}
        />
        <RevealScript />
      </body>
    </html>
  )
}
