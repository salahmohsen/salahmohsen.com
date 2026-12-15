import { useTranslations } from 'use-intl'

export function HomePage() {
  const t = useTranslations('portfolio.home')

  return (
    <main className="page-frame flex flex-col gap-3 py-16" data-test="payload-ui-barrel-sentinel">
      <h1 className="text-4xl leading-normal">{t('heading')}</h1>
      <p className="text-lg">{t('tagline')}</p>
      <p className="max-w-prose">{t('intro')}</p>
    </main>
  )
}
