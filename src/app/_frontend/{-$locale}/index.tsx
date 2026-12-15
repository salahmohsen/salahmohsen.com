import { createFileRoute } from '@tanstack/react-router'
import { createTranslator } from 'use-intl/core'

import { getMessages } from '@/shared/config/messages'
import { HomePage } from '@/modules/portfolio'

export const Route = createFileRoute('/_frontend/{-$locale}/')({
  component: HomePage,
  head: ({ match }) => {
    const { locale } = match.context
    const t = createTranslator({ locale, messages: getMessages(locale) })
    return { meta: [{ title: t('portfolio.home.title') }] }
  },
})
