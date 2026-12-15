import { useRouterState } from '@tanstack/react-router'

import { localeFromPathname } from '@/shared/lib/locale'

/** The locale of the current URL. Server and browser read the same path, so it never differs between them. */
export const useLocale = () =>
  useRouterState({ select: (state) => localeFromPathname(state.location.pathname) })
