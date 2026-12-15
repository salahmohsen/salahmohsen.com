import { createFileRoute, notFound, redirect } from '@tanstack/react-router'

import { NotFound } from '@/core/ui/not-found'
import { DEFAULT_LOCALE, isLocale } from '@/shared/config/locale'
import { defaultLocaleRedirectHref } from '@/shared/lib/locale'

export const Route = createFileRoute('/_frontend/{-$locale}')({
  beforeLoad: ({ params, location }) => {
    if (params.locale === DEFAULT_LOCALE) {
      throw redirect({
        href: defaultLocaleRedirectHref(location),
        statusCode: 301,
      })
    }
    if (params.locale !== undefined && !isLocale(params.locale)) throw notFound()
    return { locale: params.locale ?? DEFAULT_LOCALE }
  },
  notFoundComponent: NotFound,
})
