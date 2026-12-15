import { useTranslations } from 'use-intl'

import { ArcLink } from '@/components/arc/lib/arc-provider'

export function NotFound() {
  const t = useTranslations('core.notFound')

  return (
    <main className="page-frame min-h-centered-page flex flex-col items-start justify-center gap-4">
      <h1>{t('title')}</h1>
      <p>{t('body')}</p>
      <ArcLink href="/">{t('home')}</ArcLink>
    </main>
  )
}
