import type { DefaultNodeTypes, SerializedBlockNode } from '@payloadcms/richtext-lexical'
import { RichText, type JSXConvertersFunction } from '@payloadcms/richtext-lexical/react'
import {
  FeatureVideoBlock,
  ImageBlock,
  GalleryBlock,
  CalloutBlock,
  TextBesideMediaBlock,
} from '@/components/blocks'
import type {
  Project,
  FeatureVideoBlock as FeatureVideoFields,
  ProjectImageBlock,
  ProjectGalleryBlock,
  ProjectCalloutBlock,
  ProjectTextMediaBlock,
} from '@/payload-types'

type Blocks =
  | FeatureVideoFields
  | ProjectImageBlock
  | ProjectGalleryBlock
  | ProjectCalloutBlock
  | ProjectTextMediaBlock

const converters: JSXConvertersFunction<DefaultNodeTypes | SerializedBlockNode<Blocks>> = ({
  defaultConverters,
}) => ({
  ...defaultConverters,
  blocks: {
    featureVideo: ({ node }) => <FeatureVideoBlock fields={node.fields} />,
    image: ({ node }) => <ImageBlock fields={node.fields} />,
    gallery: ({ node }) => <GalleryBlock fields={node.fields} />,
    callout: ({ node }) => <CalloutBlock fields={node.fields} />,
    textMedia: ({ node }) => <TextBesideMediaBlock fields={node.fields} />,
  },
})

export function ProjectBody({ data }: { data: Project['body'] }) {
  return data ? <RichText data={data} converters={converters} /> : null
}
