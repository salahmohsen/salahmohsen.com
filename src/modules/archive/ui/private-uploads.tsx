'use client'

import { createClientFeature, UploadNode } from '@payloadcms/richtext-lexical/client'
import { useLexicalComposerContext } from '@payloadcms/richtext-lexical/lexical/react/LexicalComposerContext'
import { useLayoutEffect } from 'react'

const PrivateUploads = () => {
  const [editor] = useLexicalComposerContext()
  useLayoutEffect(
    () =>
      editor.registerNodeTransform(UploadNode, (node) => {
        const data: { relationTo?: string; pending?: unknown } = node.getData()
        if (data.pending && !data.relationTo) return
        if (data.relationTo !== 'private-media') node.remove()
      }),
    [editor],
  )
  return null
}

/** Remove pasted references to other collections before Lexical mounts their upload drawers. */
export const PrivateUploadsFeatureClient = createClientFeature({
  plugins: [{ Component: PrivateUploads, position: 'normal' }],
})
