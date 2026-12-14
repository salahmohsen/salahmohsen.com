import { DirectionProvider } from '@radix-ui/react-direction'
import { Link } from '@tanstack/react-router'
import { ThemeProvider } from 'next-themes'
import type { ReactNode } from 'react'

import { ArcProvider, type ArcLinkProps } from '@/components/arc/lib/arc-provider'
import { ToastStack, ToastStackProvider } from '@/components/arc/toast-stack/toast-stack'

function RouterLink({ href, ...props }: ArcLinkProps) {
  return <Link to={href} {...props} />
}

/**
 * The providers every public page sits in: theme (Arc's `data-theme` and the `dark` class), text direction, Arc links
 * through the router, and the toast stack.
 */
export function SiteShell({ children }: { children: ReactNode }) {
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
      <DirectionProvider dir="ltr">
        <ArcProvider link={RouterLink}>
          <ToastStackProvider>
            {children}
            <ToastStack />
          </ToastStackProvider>
        </ArcProvider>
      </DirectionProvider>
    </ThemeProvider>
  )
}
