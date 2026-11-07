'use client'

import { useEffect } from 'react'

/**
 * Marks [data-reveal] elements as shown once they scroll into view. This runs after hydration so
 * React never sees attributes it did not render. If it never runs, a CSS timer in site.css still
 * shows the content, so the page reads without JavaScript.
 */
export function RevealScript(): null {
  useEffect(() => {
    document.documentElement.classList.add('js')
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    const show = (element: Element) => element.setAttribute('data-shown', 'true')
    const observer = reduce
      ? null
      : new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (entry.isIntersecting) {
                show(entry.target)
                observer?.unobserve(entry.target)
              }
            }
          },
          { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
        )
    const scan = () =>
      document.querySelectorAll('[data-reveal]:not([data-shown])').forEach((element) => {
        if (observer) observer.observe(element)
        else show(element)
      })
    scan()
    const mutations = new MutationObserver(scan)
    mutations.observe(document.body, { childList: true, subtree: true })
    return () => {
      observer?.disconnect()
      mutations.disconnect()
    }
  }, [])
  return null
}
