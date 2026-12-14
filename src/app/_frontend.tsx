/// <reference types="vite/client" />

import { createFileRoute, Outlet } from '@tanstack/react-router'

import arcFoundation from '@/components/arc/foundation.css?url'
import { SiteShell } from '@/core/ui/site-shell'
import styles from './_frontend/styles.css?url'

export const Route = createFileRoute('/_frontend')({
  component: FrontendLayout,
  head: () => ({
    links: [
      { rel: 'stylesheet', href: arcFoundation },
      { rel: 'stylesheet', href: styles },
    ],
  }),
})

function FrontendLayout() {
  return (
    <SiteShell>
      <Outlet />
    </SiteShell>
  )
}
