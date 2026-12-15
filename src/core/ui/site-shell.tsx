import { DirectionProvider } from '@radix-ui/react-direction'
import { Link } from '@tanstack/react-router'
import { ThemeProvider } from 'next-themes'
import { useMemo, type ReactNode } from 'react'
import { IntlProvider, useLocale as useIntlLocale } from 'use-intl'

import { ArcProvider, type ArcLinkProps } from '@/components/arc/lib/arc-provider'
import { ToastStack, ToastStackProvider } from '@/components/arc/toast-stack/toast-stack'
import { getLocaleDirection } from '@/shared/config/locale'
import { getMessages } from '@/shared/config/messages'
import { localizePath } from '@/shared/lib/locale'

import { SiteHeader } from './site-header'
import { useLocale } from './use-locale'

function RouterLink({ href, ...props }: ArcLinkProps) {
  return <Link to={localizePath(useIntlLocale(), href)} {...props} />
}

/**
 * The providers every public page sits in: theme (Arc's `data-theme` and the `dark` class), the language and text
 * direction of the URL, Arc links through the router that keep the language, and the toast stack.
 * `now` is the server's clock, so dates format the same in the server HTML and in the browser.
 */
export function SiteShell({ children, now }: { children: ReactNode; now: string }) {
  const locale = useLocale()
  const date = useMemo(() => new Date(now), [now])

  return (
    <ThemeProvider
      attribute={['data-theme', 'class']}
      defaultTheme="system"
      enableSystem
      disableTransitionOnChange
      storageKey="salahmohsen-theme"
      // WARNING: the theme script must run only from the server HTML; the client copy stays inert so React 19 does not warn.
      // oxlint-disable-next-line react-doctor/no-hydration-branch-on-browser-global
      scriptProps={{ type: typeof window === 'undefined' ? 'text/javascript' : 'text/plain' }}
    >
      <IntlProvider
        locale={locale}
        messages={getMessages(locale)}
        timeZone="Africa/Cairo"
        now={date}
      >
        <DirectionProvider dir={getLocaleDirection(locale)}>
          <ArcProvider link={RouterLink}>
            <ToastStackProvider>
              <SiteHeader />
              {children}
              <ToastStack />
            </ToastStackProvider>
          </ArcProvider>
        </DirectionProvider>
      </IntlProvider>
    </ThemeProvider>
  )
}
