'use client'

import { useEffect, useRef, useState } from 'react'

type Source = { url: string; mime?: string | null }

/**
 * Muted demonstration clip. Plays only while visible, stops offscreen, and offers a real
 * pause control. Reduced-motion visitors, and clickToPlay clips, start from the poster.
 */
export function FeaturePlayer({
  video,
  mobileVideo,
  poster,
  posterAlt,
  autoplay,
  loop,
  ratio,
}: {
  video: Source
  mobileVideo?: Source
  poster: string
  posterAlt: string
  autoplay: boolean
  loop: boolean
  ratio: string
}) {
  const ref = useRef<HTMLVideoElement>(null)
  const [playing, setPlaying] = useState(false)
  const [manual, setManual] = useState(false) // true once the visitor chose play or pause

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
      ?.saveData
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) {
          element.pause()
          return
        }
        if (autoplay && !reduce && !saveData && !manual) {
          element.play().catch(() => setPlaying(false)) // autoplay can be rejected
        }
      },
      { threshold: 0.4 },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [autoplay, manual])

  function toggle() {
    const element = ref.current
    if (!element) return
    setManual(true)
    if (element.paused) element.play().catch(() => setPlaying(false))
    else element.pause()
  }

  return (
    <div className="feature__media" style={{ aspectRatio: ratio }}>
      <video
        ref={ref}
        muted
        playsInline
        loop={loop}
        preload="none"
        poster={poster}
        aria-label={posterAlt}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
      >
        {mobileVideo ? (
          <source src={mobileVideo.url} type={mobileVideo.mime ?? undefined} media="(max-width: 40rem)" />
        ) : null}
        <source src={video.url} type={video.mime ?? undefined} />
      </video>
      <button type="button" className="feature__control" onClick={toggle} aria-pressed={playing}>
        {playing ? 'Pause demo' : 'Play demo'}
      </button>
    </div>
  )
}
