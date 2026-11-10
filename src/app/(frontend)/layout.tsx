import type { Metadata, Viewport } from 'next'
import { Bricolage_Grotesque, Cairo, Instrument_Sans, JetBrains_Mono } from 'next/font/google'
import React from 'react'
import { RevealScript } from '@/components/site/RevealScript'
import { SiteFooter } from '@/components/site/SiteFooter'
import { SiteHeader } from '@/components/site/SiteHeader'
import { getHomeContent } from '@/lib/home'
import '@/components/arc/foundation.css'
import './site.css'

const display = Bricolage_Grotesque({
  subsets: ['latin'],
  variable: '--font-display',
  axes: ['wdth', 'opsz'],
  display: 'swap',
})
const arabic = Cairo({
  subsets: ['arabic', 'latin'],
  variable: '--font-arabic',
  weight: ['400', '600', '800', '900'],
  display: 'swap',
})
const body = Instrument_Sans({ subsets: ['latin'], variable: '--font-body', display: 'swap' })
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' })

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
        <SiteHeader action={home.primaryAction} />
        <main id="main">{children}</main>
        <SiteFooter
          email={home.profile.email}
          location={home.profile.location}
          links={home.profile.socialLinks}
          resumeUrl={home.profile.resume?.url ?? null}
        />
        <RevealScript />
      </body>
    </html>
  )
}
