/// <reference types="vite/client" />

import { createFileRoute, Outlet } from '@tanstack/react-router'
import { createTranslator } from 'use-intl/core'

import arcFoundation from '@/components/arc/foundation.css?url'
import { getSiteOrigin } from '@/core/server/site-origin.functions'
import { SiteShell } from '@/core/ui/site-shell'
import { getMessages } from '@/shared/config/messages'
import { localeFromPathname } from '@/shared/lib/locale'
import { localeHead } from '@/shared/lib/seo'
import styles from './_frontend/styles.css?url'

const noSeo = { links: [], meta: [] }

export const Route = createFileRoute('/_frontend')({
  component: FrontendLayout,
  loader: () => getSiteOrigin(),
  staleTime: Infinity,
  head: ({ loaderData, matches }) => {
    const locale = localeFromPathname(matches.at(-1)?.pathname ?? '/')
    const t = createTranslator({ locale, messages: getMessages(locale) })
    const missing = matches.some((match) => match.status === 'notFound' || match._notFound)
    const seo =
      missing || !loaderData
        ? noSeo
        : localeHead({
            origin: loaderData.origin,
            pathname: matches.at(-1)?.pathname ?? '/',
            locale,
          })

    return {
      links: [
        { rel: 'stylesheet', href: arcFoundation },
        { rel: 'stylesheet', href: styles },
        ...seo.links,
      ],
      meta: [{ title: missing ? t('core.notFound.title') : t('core.siteName') }, ...seo.meta],
    }
  },
})

function FrontendLayout() {
  const { now } = Route.useLoaderData()

  return (
    <SiteShell now={now}>
      <Outlet />
    </SiteShell>
  )
}
