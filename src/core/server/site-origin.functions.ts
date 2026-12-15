import { createServerFn } from '@tanstack/react-start'

/** The public origin for canonical URLs, and the server's clock so hydration formats dates like the SSR HTML did. */
export const getSiteOrigin = createServerFn({ method: 'GET' }).handler(async () => {
  const [{ ENV }, { getRequestUrl }] = await Promise.all([
    import('varlock/env'),
    import('@tanstack/react-start/server'),
    import('varlock/auto-load'),
  ])
  return { origin: ENV.SERVER_URL ?? getRequestUrl().origin, now: new Date().toISOString() }
})
