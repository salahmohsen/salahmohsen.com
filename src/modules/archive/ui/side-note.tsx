'use client'

import { Plus } from 'lucide-react'
import { useRef, useState } from 'react'
import { Button } from '@/components/arc/button/button'
import { Dialog, DialogContent, DialogTrigger } from '@/components/arc/dialog/dialog'
import { Textarea } from '@/components/arc/textarea/textarea'
import { emptyDraft, saveCapture } from './draft'
import { Language } from './capture-writing'
import { useCopy } from './desk'
import './capture.css'

type NoteState = 'closed' | 'editing' | 'saving' | 'failed' | 'saved'

type NoteProps = {
  remember: () => (() => void) | undefined
  onSaved?: (entryId: number) => void
}

function useSideNote({ remember, onSaved }: NoteProps) {
  const { ar } = useCopy()
  const [draft, setDraft] = useState(() => emptyDraft(ar, 'note'))
  const [state, setState] = useState<NoteState>('closed')
  const note = useRef<HTMLTextAreaElement>(null)
  const restore = useRef<() => void>(undefined)
  const pending = state === 'saving'
  const open = state !== 'closed' && state !== 'saved'
  const save = async () => {
    setState('saving')
    let receipt
    try {
      receipt = await saveCapture(draft, null)
    } catch {
      setState('failed')
      return
    }
    setDraft(emptyDraft(ar, 'note'))
    setState('saved')
    if (receipt.entry) onSaved?.(receipt.entry)
  }
  const toggle = (open: boolean) => {
    if (pending) return
    if (open) restore.current = remember()
    setState(open ? 'editing' : 'closed')
  }
  return { state, draft, setDraft, pending, open, save, toggle, restore, note }
}

export function SideNote(props: NoteProps) {
  const { ar, t } = useCopy()
  const { state, draft, setDraft, pending, open, save, toggle, restore, note } = useSideNote(props)
  const lang = t('en', 'ar')
  const dir = ar ? 'rtl' : 'ltr'
  const label = draft.body ? t('Resume note', 'كمّل الملاحظة') : t('Separate note', 'ملاحظة منفصلة')
  return (
    <div className="archive-side-note" lang={lang} dir={dir}>
      {state === 'saved' && <span role="status">{t('Note saved', 'تم حفظ الملاحظة')}</span>}
      <Dialog open={open} onOpenChange={toggle}>
        <DialogTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onMouseDown={(event) => event.preventDefault()}
          >
            <Plus size={16} strokeWidth={1.75} aria-hidden />
            {label}
          </Button>
        </DialogTrigger>
        <DialogContent
          lang={lang}
          dir={dir}
          title={t('Write a separate note', 'اكتب ملاحظة منفصلة')}
          closeLabel={t('Close note', 'أغلق الملاحظة')}
          description={t(
            'Save only this note, dated today in Cairo. Archive agents can read it. Closing keeps the draft until you leave this page.',
            'الحفظ هنا للملاحظة وحدها بتاريخ اليوم في القاهرة. يمكن لوكلاء الأرشيف قراءتها. عند الإغلاق تبقى المسودة حتى تغادر الصفحة.',
          )}
          onOpenAutoFocus={(event) => {
            event.preventDefault()
            note.current?.focus()
          }}
          onCloseAutoFocus={(event) => {
            if (!restore.current) return
            event.preventDefault()
            restore.current()
          }}
          onKeyDown={(event) => {
            if ((event.metaKey || event.ctrlKey) && event.code === 'KeyS') {
              event.preventDefault()
              event.stopPropagation()
            }
          }}
        >
          <div className="archive-stack archive-note-dialog" aria-busy={pending}>
            <Textarea
              ref={note}
              dir="auto"
              rows={5}
              label={t('Note', 'الملاحظة')}
              value={draft.body}
              readOnly={pending}
              onChange={(event) => setDraft({ ...draft, body: event.target.value })}
            />
            <Language
              value={draft.language}
              disabled={pending}
              onChange={(language) => setDraft({ ...draft, language })}
            />
            <NoteActions
              state={state}
              empty={!draft.body.trim()}
              save={() => void save()}
              cancel={() => toggle(false)}
            />
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function NoteActions({
  state,
  empty,
  save,
  cancel,
}: {
  state: NoteState
  empty: boolean
  save: () => void
  cancel: () => void
}) {
  const { t } = useCopy()
  const pending = state === 'saving'
  return (
    <>
      {state === 'failed' && (
        <span role="alert">
          {t(
            'Save unconfirmed. Your note is still here. Check Entries before saving again.',
            'لم يتأكد الحفظ. ملاحظتك ما زالت هنا. راجع النصوص قبل الحفظ مجددًا.',
          )}
        </span>
      )}
      {pending && <span role="status">{t('Saving note…', 'جارٍ حفظ الملاحظة…')}</span>}
      <div className="archive-row">
        <Button type="button" disabled={empty} loading={pending} onClick={save}>
          {t('Save note and return', 'احفظ الملاحظة وارجع')}
        </Button>
        <Button type="button" variant="ghost" disabled={pending} onClick={cancel}>
          {t('Cancel', 'إلغاء')}
        </Button>
      </div>
    </>
  )
}
