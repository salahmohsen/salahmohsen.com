'use client'

import { createClientFeature } from '@payloadcms/richtext-lexical/client'
import {
  $getSelection,
  $setSelection,
  SKIP_SCROLL_INTO_VIEW_TAG,
  type BaseSelection,
} from '@payloadcms/richtext-lexical/lexical'
import { useLexicalComposerContext } from '@payloadcms/richtext-lexical/lexical/react/LexicalComposerContext'
import { useLexicalEditable } from '@payloadcms/richtext-lexical/lexical/react/useLexicalEditable'
import { useEffect, useRef } from 'react'
import { useOwnerSession } from './desk'
import { rememberPlace } from './draft'
import { SideNote } from './side-note'

function EntryNote() {
  const [editor] = useLexicalComposerContext()
  const editable = useLexicalEditable()
  const owner = useOwnerSession()
  const lastSelection = useRef<BaseSelection | null>(null)
  useEffect(
    () =>
      editor.registerUpdateListener(({ editorState, dirtyElements }) => {
        const selection = editorState.read($getSelection)
        if (selection || dirtyElements.size) lastSelection.current = selection
      }),
    [editor],
  )
  const remember = () => {
    const root = editor.getRootElement()
    if (!root) return
    const selection = editor.getEditorState().read($getSelection) ?? lastSelection.current
    return rememberPlace(root, () => {
      if (selection)
        editor.update(() => $setSelection(selection.clone()), {
          discrete: true,
          tag: SKIP_SCROLL_INTO_VIEW_TAG,
        })
    })
  }
  return owner && editable ? <SideNote remember={remember} /> : null
}

export const SideNoteFeatureClient = createClientFeature({
  plugins: [{ Component: EntryNote, position: 'aboveContainer' }],
})
