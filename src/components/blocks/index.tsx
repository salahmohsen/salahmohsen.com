import Image from 'next/image'
import { FeaturePlayer } from '@/components/site/FeaturePlayer'
import type {
  FeatureVideoBlock as VideoFields,
  Media,
  ProjectCalloutBlock,
  ProjectGalleryBlock,
  ProjectImageBlock,
  ProjectTextMediaBlock,
} from '@/payload-types'

const media = (value: number | Media | null | undefined): Media | null =>
  value && typeof value === 'object' && value.url ? value : null

function Picture({ value, sizes }: { value: number | Media; sizes: string }) {
  const item = media(value)
  if (!item?.url) return null
  return (
    <Image
      src={item.url}
      alt={item.alt}
      width={item.width ?? 1600}
      height={item.height ?? 1000}
      sizes={sizes}
      unoptimized
    />
  )
}

export function FeatureVideoBlock({ fields }: { fields: VideoFields }) {
  const video = media(fields.video)
  const poster = media(fields.poster)
  if (!video || !poster) return null
  const mobile = media(fields.mobileVideo)
  const presentation = fields.presentation ?? 'plain'
  return (
    <section className={`block feature feature--${presentation}`} aria-label={fields.title}>
      <FeaturePlayer
        video={{ url: video.url!, mime: video.mimeType }}
        mobileVideo={mobile ? { url: mobile.url!, mime: mobile.mimeType } : undefined}
        poster={poster.url!}
        posterAlt={poster.alt}
        autoplay={fields.playback === 'autoplayWhenVisible'}
        loop={fields.loop !== false}
        ratio={poster.width && poster.height ? `${poster.width} / ${poster.height}` : '16 / 9'}
      />
      <h3>{fields.title}</h3>
      <p>{fields.explanation}</p>
      {fields.transcript ? (
        <details>
          <summary>Transcript and description</summary>
          <p>{fields.transcript}</p>
        </details>
      ) : null}
    </section>
  )
}

export function ImageBlock({ fields }: { fields: ProjectImageBlock }) {
  const item = media(fields.image)
  if (!item) return null
  return (
    <figure className="block">
      <Picture value={fields.image} sizes="(max-width: 78rem) 100vw, 78rem" />
      {fields.caption || item.caption ? <figcaption>{fields.caption || item.caption}</figcaption> : null}
    </figure>
  )
}

export function GalleryBlock({ fields }: { fields: ProjectGalleryBlock }) {
  return (
    <section className="block gallery">
      {fields.images?.map((item, index) => (
        <figure key={item.id || index}>
          <Picture value={item.image} sizes="(max-width: 52rem) 100vw, 33vw" />
          {item.caption ? <figcaption>{item.caption}</figcaption> : null}
        </figure>
      ))}
    </section>
  )
}

export function CalloutBlock({ fields }: { fields: ProjectCalloutBlock }) {
  return (
    <aside className="block callout">
      {fields.title ? <h2>{fields.title}</h2> : null}
      <p>{fields.text}</p>
    </aside>
  )
}

export function TextBesideMediaBlock({ fields }: { fields: ProjectTextMediaBlock }) {
  return (
    <section className="block text-media">
      <div>
        {fields.title ? <h2>{fields.title}</h2> : null}
        <p>{fields.text}</p>
      </div>
      <Picture value={fields.image} sizes="(max-width: 52rem) 100vw, 50vw" />
    </section>
  )
}
