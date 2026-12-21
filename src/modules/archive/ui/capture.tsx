'use client'

import { useRef, useState, type SubmitEvent } from 'react'
import { ChevronDown } from 'lucide-react'
import { Button } from '@/components/arc/button/button'
import { Checkbox } from '@/components/arc/checkbox/checkbox'
import { Input } from '@/components/arc/input/input'
import { Select } from '@/components/arc/select/select'
import { Textarea } from '@/components/arc/textarea/textarea'
import { capturePath, type Receipt } from '../model/capture'
import { emptyDraft, rememberPlace, saveCapture, type Destination, type Draft } from './draft'
import { Language } from './capture-writing'
import { Feedback, useCopy, useOperation } from './desk'
import { CreateButton } from './create-button'
import { recordUrl } from './requests'
import { SideNote } from './side-note'

export type Target = { title: string } & Destination
export type Choose = (target: Target | null) => void

type CaptureProps = {
  target: Target | null
  choose: Choose
  refresh: () => void
  onSaved?: (entryId: number) => void
}

const destinationFor = (target: Target | null) => {
  if (!target) return null
  return target.action === 'reflect'
    ? { action: target.action, encounter: target.encounter }
    : { action: target.action, source: target.source }
}

type WritingProps = {
  linked: boolean
  log: boolean
  draft: Draft
  change: (fields: Partial<Draft>) => void
}

function useWritingDetails(draft: Draft, log: boolean) {
  const { t, day } = useCopy()
  const writingNow = t('Writing now', 'بكتب دلوقتي')
  const encounterDate = draft.date ? day(draft.date) : t('Today in Cairo', 'اليوم في القاهرة')
  const writingDate = draft.writtenAt === 'now' ? writingNow : day(draft.writtenAt)
  const kinds = [
    { value: 'diary', label: t('Diary', 'يوميات') },
    { value: 'note', label: t('Note', 'ملاحظة') },
    { value: 'dream', label: t('Dream', 'حلم') },
    { value: 'poem', label: t('Poem', 'قصيدة') },
    { value: 'reflection', label: t('Reflection', 'تأمل') },
  ]
  return {
    kinds,
    kindLabel: kinds.find((item) => item.value === draft.kind)?.label,
    writingNow,
    dateLabel: log ? encounterDate : writingDate,
  }
}

function WritingOptions({ linked, log, draft, change }: WritingProps) {
  const { ar, t } = useCopy()
  const { kinds, kindLabel, dateLabel, writingNow } = useWritingDetails(draft, log)
  return (
    <details>
      <summary>
        <span>
          {!linked && <>{kindLabel} · </>}
          {dateLabel} · {t('Details', 'التفاصيل')}
        </span>
        <ChevronDown size={16} aria-hidden />
      </summary>
      <div className="archive-writing-options">
        <Input
          name="title"
          dir="auto"
          value={draft.title}
          onChange={(event) => change({ title: event.target.value })}
          label={t('Title (optional)', 'العنوان (اختياري)')}
        />
        <Input
          name="date"
          type="date"
          value={draft.date}
          onChange={(event) => change({ date: event.target.value })}
          label={
            log
              ? t(
                  'Encounter date (defaults to today in Cairo)',
                  'تاريخ اللقاء (اليوم في القاهرة تلقائيًا)',
                )
              : t('Context date (optional)', 'تاريخ السياق (اختياري)')
          }
        />
        {!linked && (
          <Select
            name="kind"
            dir={ar ? 'rtl' : 'ltr'}
            label={t('Kind', 'النوع')}
            value={draft.kind}
            onValueChange={(kind) => change({ kind })}
            options={kinds}
          />
        )}
        <Language value={draft.language} onChange={(language) => change({ language })} />
        <Checkbox
          label={writingNow}
          checked={draft.writtenAt === 'now'}
          onCheckedChange={(checked) => change({ writtenAt: checked === true ? 'now' : '' })}
        />
        {draft.writtenAt !== 'now' && (
          <Input
            name="writtenAt"
            type="date"
            label={t('Writing date (blank if unknown)', 'تاريخ الكتابة (سيبه فاضي لو مش معروف)')}
            value={draft.writtenAt}
            onChange={(event) => change({ writtenAt: event.target.value })}
          />
        )}
      </div>
    </details>
  )
}

function Saved({ receipt }: { receipt: Receipt }) {
  const { t } = useCopy()
  return (
    <div role="status" className="archive-row">
      {t('Saved', 'تم الحفظ')}
      {receipt.entry && (
        <a target="_blank" rel="noopener" href={recordUrl('entries', receipt.entry)}>
          {t('Open writing', 'افتح النص')}
        </a>
      )}
      {receipt.encounter && (
        <a target="_blank" rel="noopener" href={recordUrl('encounters', receipt.encounter)}>
          {t('Open encounter', 'افتح اللقاء')}
        </a>
      )}
    </div>
  )
}

function CaptureActions({
  log,
  pending,
  empty,
}: {
  log: boolean
  pending: boolean
  empty: boolean
}) {
  const { t } = useCopy()
  return (
    <>
      <div className="archive-row archive-capture-actions">
        <Button size="sm" type="submit" loading={pending} disabled={!log && empty}>
          {log ? t('Log encounter', 'سجّل اللقاء') : t('Save writing', 'احفظ النص')}
        </Button>
        <CreateButton collection="entries">{t('Full editor', 'المحرّر الكامل')}</CreateButton>
      </div>
      <small>
        {log &&
          t(
            'Each log adds one private encounter. Only a reflection adds an entry. ',
            'كل تسجيل يضيف لقاءً خاصًا. التأمل وحده يضيف نصًا. ',
          )}
        {t(
          'Archive agents can read saved entries. Reloading or leaving the desk clears unsaved drafts.',
          'وكلاء الأرشيف يقدروا يقروا النصوص المحفوظة. لو حدّثت الصفحة أو خرجت من المكتب، المسودات اللي ما حفظتهاش هتضيع.',
        )}
      </small>
    </>
  )
}

function useCapture({ target, choose, refresh, onSaved }: CaptureProps) {
  const { ar } = useCopy()
  const [receipt, setReceipt] = useState<Receipt>()
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})
  const destination = destinationFor(target)
  const key = JSON.stringify(destination)
  const draft = drafts[key] ?? emptyDraft(ar, 'diary')
  const operation = useOperation()
  const log = target?.action === 'log'
  const change = (fields: Partial<Draft>) => {
    setReceipt(undefined)
    setDrafts((current) => ({ ...current, [key]: { ...draft, ...fields } }))
  }
  const saved = (entryId: number) => {
    onSaved?.(entryId)
    refresh()
  }
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    setReceipt(undefined)
    operation.run(async () => {
      const result = await saveCapture(draft, destination)
      setDrafts(({ [key]: _saved, ...rest }) => rest)
      setReceipt(result)
      choose(null)
      if (result.entry) saved(result.entry)
      else refresh()
    })
  }
  return { draft, change, log, operation, receipt, saved, submit }
}

export function CaptureForm(props: CaptureProps) {
  const { t } = useCopy()
  const { target, choose } = props
  const { draft, change, log, operation, receipt, saved, submit } = useCapture(props)
  const body = useRef<HTMLTextAreaElement>(null)
  const remember = () => {
    const field = body.current
    if (!field) return
    const { selectionStart, selectionEnd, selectionDirection } = field
    return rememberPlace(field, () =>
      field.setSelectionRange(selectionStart, selectionEnd, selectionDirection),
    )
  }
  return (
    <form
      method="post"
      action={'/api' + capturePath}
      id="archive-capture"
      onSubmit={submit}
      className="archive-stack"
    >
      <fieldset disabled={operation.pending} className="archive-stack">
        <div className="archive-row">
          <h2>{t('Quick capture', 'كتابة سريعة')}</h2>
          <SideNote remember={remember} onSaved={saved} />
        </div>
        {target && (
          <div className="archive-row">
            <bdi>{target.title}</bdi>
            <Button type="button" variant="ghost" onClick={() => choose(null)}>
              {t('Unlink', 'إلغاء الربط')}
            </Button>
          </div>
        )}
        <div className="archive-compose">
          <Textarea
            name="body"
            dir="auto"
            rows={5}
            placeholder={t('What’s on your mind?', 'إيه اللي في بالك؟')}
            ref={body}
            value={draft.body}
            onChange={(event) => change({ body: event.target.value })}
            required={!log}
            label={log ? t('Reflection (optional)', 'تأمل (اختياري)') : t('Write', 'اكتب')}
          />
          <WritingOptions linked={!!target} log={log} draft={draft} change={change} />
        </div>
        <CaptureActions log={log} pending={operation.pending} empty={!draft.body.trim()} />
      </fieldset>
      <Feedback {...operation} />
      {receipt && <Saved receipt={receipt} />}
    </form>
  )
}
