import { withPayloadRoot } from '@payloadcms/tanstack-start/client'
import { createRootRoute, HeadContent, Scripts } from '@tanstack/react-router'

import { useLocale } from '@/core/ui/use-locale'
import { getLocaleDirection } from '@/shared/config/locale'

export const Route = createRootRoute({
  shellComponent: withPayloadRoot(FrontendRoot),
})

function FrontendRoot({ children }: { children: React.ReactNode }) {
  const locale = useLocale()

  return (
    <html lang={locale} dir={getLocaleDirection(locale)} suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  )
}
