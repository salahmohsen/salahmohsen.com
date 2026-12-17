'use client'

import { createClientFeature, UploadNode } from '@payloadcms/richtext-lexical/client'
import { useLexicalComposerContext } from '@payloadcms/richtext-lexical/lexical/react/LexicalComposerContext'
import { useLayoutEffect } from 'react'

import { positiveRelationId } from '../model/entry-links'

const isPending = (data: { relationTo?: string; pending?: unknown }) =>
  data.pending && !data.relationTo

const PrivateUploads = () => {
  const [editor] = useLexicalComposerContext()
  useLayoutEffect(
    () =>
      editor.registerNodeTransform(UploadNode, (node) => {
        const data = node.getData()
        if (isPending(data)) return
        const value = positiveRelationId(data.value)
        if (data.relationTo !== 'private-media' || value === undefined) node.remove()
        else if (data.value !== value) node.setData({ ...data, value })
      }),
    [editor],
  )
  return null
}

/** Remove pasted references to other collections before Lexical mounts their upload drawers. */
export const PrivateUploadsFeatureClient = createClientFeature({
  plugins: [{ Component: PrivateUploads, position: 'normal' }],
})
