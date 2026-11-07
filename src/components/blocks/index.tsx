import type { FeatureVideoBlock as VideoFields, ProjectImageBlock, ProjectGalleryBlock, ProjectCalloutBlock, ProjectTextMediaBlock } from '@/payload-types'

export function FeatureVideoBlock({ fields }: { fields: VideoFields }) {
  return <section><h2>{fields.title}</h2><p>{fields.explanation}</p></section>
}
export function ImageBlock({ fields }: { fields: ProjectImageBlock }) {
  return <figure><figcaption>{fields.caption || (typeof fields.image === 'object' ? fields.image?.alt : '')}</figcaption></figure>
}
export function GalleryBlock({ fields }: { fields: ProjectGalleryBlock }) {
  return <section>{fields.images?.map((item, index) => <ImageBlock key={item.id || index} fields={{ ...item, blockType: 'image' }} />)}</section>
}
export function CalloutBlock({ fields }: { fields: ProjectCalloutBlock }) {
  return <aside><h2>{fields.title}</h2><p>{fields.text}</p></aside>
}
export function TextBesideMediaBlock({ fields }: { fields: ProjectTextMediaBlock }) {
  return <section><h2>{fields.title}</h2><p>{fields.text}</p><ImageBlock fields={{ image: fields.image, blockType: 'image' }} /></section>
}
