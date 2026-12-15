import { createFileRoute, notFound, redirect } from '@tanstack/react-router'

import { NotFound } from '@/core/ui/not-found'
import { DEFAULT_LOCALE, isLocale } from '@/shared/config/locale'
import { stripLocalePrefix } from '@/shared/lib/locale'

export const Route = createFileRoute('/_frontend/{-$locale}')({
  beforeLoad: ({ params, location }) => {
    if (params.locale === DEFAULT_LOCALE) {
      throw redirect({
        href: `${stripLocalePrefix(location.pathname)}${location.searchStr}${location.hash ? `#${location.hash}` : ''}`,
        statusCode: 301,
      })
    }
    if (params.locale !== undefined && !isLocale(params.locale)) throw notFound()
    return { locale: params.locale ?? DEFAULT_LOCALE }
  },
  notFoundComponent: NotFound,
})
