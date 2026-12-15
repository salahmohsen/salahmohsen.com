import { useTranslations } from 'use-intl'

import { ArcLink } from '@/components/arc/lib/arc-provider'

import { LanguageSwitcher } from './language-switcher'

export function SiteHeader() {
  const t = useTranslations('core')

  return (
    <header className="page-frame flex items-center justify-between gap-4 py-4">
      <ArcLink href="/">{t('siteName')}</ArcLink>
      <LanguageSwitcher />
    </header>
  )
}
