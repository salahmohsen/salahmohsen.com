'use client'
import { post, recordUrl } from './requests'
import { useState, type SubmitEvent } from 'react'
import { Button } from '@/components/arc/button/button'
import { Input } from '@/components/arc/input/input'
import { Select } from '@/components/arc/select/select'
import { Textarea } from '@/components/arc/textarea/textarea'
import { capturePath, captureRequest, type Receipt } from '../model/capture'
import { cairoDay } from '../model/correspondence'
import { Feedback, useCopy, useOperation } from './desk'

export type Target = { title: string } & (
  | { action: 'log' | 'about'; source: number }
  | { action: 'reflect'; encounter: number }
)
export type Choose = (target: Target | null) => void

const captureTarget = (data: FormData, target: Target | null) => {
  if (!target) return { action: 'write', kind: data.get('kind') }
  return target.action === 'reflect'
    ? { action: target.action, encounter: target.encounter }
    : { action: target.action, source: target.source }
}

const request = (form: HTMLFormElement, target: Target | null) => {
  const data = new FormData(form)
  const body = String(data.get('body'))
  const date = data.get('date') ? data.get('date') : cairoDay(new Date())
  const writing = body.trim()
    ? { body, title: data.get('title'), language: data.get('language') }
    : undefined
  return captureRequest.parse({ ...captureTarget(data, target), date, writing })
}

function WritingOptions({ linked }: { linked: boolean }) {
  const { ar, t } = useCopy()
  return (
    <div className="archive-columns">
      <Input
        name="title"
        dir="auto"
        label={t('Title (defaults to date)', 'العنوان (التاريخ تلقائيًا)')}
      />
      <Input
        name="date"
        type="date"
        label={t('Date (today in Cairo if empty)', 'التاريخ (اليوم في القاهرة إن تركته فارغًا)')}
      />
      {!linked && (
        <Select
          name="kind"
          label={t('Kind', 'النوع')}
          defaultValue="diary"
          options={[
            { value: 'diary', label: t('Diary', 'يوميات') },
            { value: 'note', label: t('Note', 'ملاحظة') },
            { value: 'dream', label: t('Dream', 'حلم') },
            { value: 'poem', label: t('Poem', 'قصيدة') },
            { value: 'reflection', label: t('Reflection', 'تأمل') },
          ]}
        />
      )}
      <Select
        name="language"
        label={t('Language', 'اللغة')}
        defaultValue={ar ? 'ar-eg' : 'en'}
        options={[
          { value: 'en', label: 'English' },
          { value: 'ar-eg', label: 'عامية مصرية' },
          { value: 'ar-msa', label: 'فصحى' },
          { value: 'mixed', label: t('Mixed', 'مختلط') },
        ]}
      />
    </div>
  )
}

function Saved({ receipt }: { receipt: Receipt }) {
  const { t } = useCopy()
  return (
    <div role="status" className="archive-row">
      {t('Saved', 'تم الحفظ')}
      {receipt.entry && (
        <a href={recordUrl('entries', receipt.entry)}>{t('Open writing', 'افتح النص')}</a>
      )}
      {receipt.encounter && (
        <a href={recordUrl('encounters', receipt.encounter)}>
          {t('Open encounter', 'افتح اللقاء')}
        </a>
      )}
    </div>
  )
}

function CaptureFields({
  log,
  linked,
  pending,
}: {
  log: boolean
  linked: boolean
  pending: boolean
}) {
  const { t } = useCopy()
  return (
    <>
      <Textarea
        name="body"
        dir="auto"
        required={!log}
        label={log ? t('Reflection (optional)', 'تأمل (اختياري)') : t('Write', 'اكتب')}
      />
      <details>
        <summary>{t('Title, kind, date and language', 'العنوان والنوع والتاريخ واللغة')}</summary>
        <WritingOptions linked={linked} />
      </details>
      <div className="archive-row">
        <Button type="submit" loading={pending}>
          {log ? t('Log encounter', 'سجّل اللقاء') : t('Save writing', 'احفظ النص')}
        </Button>
        <a href={recordUrl('entries', 'create')}>
          {t('Rich editor or correspondence', 'المحرر الكامل أو المراسلات')}
        </a>
      </div>
      <small>
        {log
          ? t(
              'Each log adds one private encounter. Only a reflection adds an entry.',
              'كل تسجيل يضيف لقاءً خاصًا. التأمل وحده يضيف نصًا.',
            )
          : t(
              'Saves one entry. No new activity or analysis.',
              'يحفظ نصًا واحدًا بلا نشاط جديد أو تحليل.',
            )}
      </small>
      <small>
        {t(
          'Archive agents can read entries and works. Drafts stay here until you leave.',
          'يمكن لوكلاء الأرشيف قراءة النصوص والأعمال. تفقد المسودة عند المغادرة.',
        )}
      </small>
    </>
  )
}

type CaptureProps = { target: Target | null; choose: Choose; refresh: () => void }
export function CaptureForm({ target, choose, refresh }: CaptureProps) {
  const { t } = useCopy()
  const [receipt, setReceipt] = useState<Receipt>()
  const operation = useOperation()
  const log = target?.action === 'log'
  const submit = (event: SubmitEvent<HTMLFormElement>) => {
    event.preventDefault()
    const form = event.currentTarget
    setReceipt(undefined)
    operation.run(async () => {
      const result = await post<Receipt>(capturePath, request(form, target))
      form.reset()
      setReceipt(result)
      choose(null)
      refresh()
    })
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
        {target && (
          <div className="archive-row">
            <bdi>{target.title}</bdi>
            <Button type="button" variant="ghost" onClick={() => choose(null)}>
              {t('Unlink', 'إلغاء الربط')}
            </Button>
          </div>
        )}
        <CaptureFields log={log} linked={!!target} pending={operation.pending} />
      </fieldset>
      <Feedback {...operation} />
      {receipt && <Saved receipt={receipt} />}
    </form>
  )
}
