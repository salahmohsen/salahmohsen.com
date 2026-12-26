'use client'
import { useState } from 'react'
import { Button } from '@/components/arc/button/button'
import { Input } from '@/components/arc/input/input'
import { calendarPath, type CalendarStatus, type CalendarView } from '../model/calendar'
import { Feedback, useCopy, useOperation } from './desk'
import { post } from './requests'

const format = (locale: string) => ({
  timed: new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Cairo',
  }),
  day: new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }),
})
const english = format('en-GB')
const arabic = format('ar-EG')

function Delivery({ view }: { view?: CalendarView }) {
  const { t, ar, n, term } = useCopy()
  if (!view) return <p>{t('No delivery yet.', 'لسه مفيش بيانات وصلت.')}</p>
  const { timed, day } = ar ? arabic : english
  return (
    <div className="archive-stack">
      <p>
        {t('Last delivery', 'آخر وصول')} <bdi>{timed.format(view.received)}</bdi> ·{' '}
        {t('Cairo time', 'بتوقيت القاهرة')}
      </p>
      <p>
        {t('Partial coverage', 'تغطية جزئية')} ·{' '}
        <bdi>{timed.formatRange(Date.parse(view.from), Date.parse(view.until))}</bdi>
      </p>
      <p>
        {t('Plans', 'الخطط')} {n(view.plans.length)} ·{' '}
        {t('Cancellations received', 'الإلغاءات المستلمة')} {n(view.cancelled)}
      </p>
      {view.plans.length > 0 && (
        <ul>
          {view.plans.map(({ id, status, start, end }) => (
            <li key={id}>
              {start.length === 10 ? (
                <>
                  {t('All day', 'طول اليوم')}{' '}
                  <bdi>{day.formatRange(Date.parse(start), Date.parse(end) - 1)}</bdi>
                </>
              ) : (
                <bdi>{timed.formatRange(Date.parse(start), Date.parse(end))}</bdi>
              )}
              {' · '}
              {status === 'tentative' ? t('Tentative', 'مبدئي') : term('planned')}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

async function fingerprint(id: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(id))
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function SelectCalendar({ allow }: { allow: (id: string) => void }) {
  const { t } = useCopy()
  const [id, set] = useState('')
  return (
    <>
      <p>
        {t(
          'Imports are off. Use the same calendar ID in n8n. Only its fingerprint goes to Brain.',
          'الاستيراد متوقّف. استخدم نفس معرّف التقويم في n8n. اللي بيوصل هنا بصمة المعرّف بس.',
        )}
      </p>
      <Input
        label={t('Calendar ID', 'معرّف التقويم')}
        autoComplete="off"
        spellCheck={false}
        dir="ltr"
        value={id}
        onChange={(event) => set(event.target.value)}
      />
      <div>
        <Button
          variant="secondary"
          disabled={!/^[^\s/@]+@[^\s/@]+$/u.test(id)}
          onClick={() => allow(id)}
        >
          {t('Allow plan imports', 'اسمح باستيراد الخطط')}
        </Button>
      </div>
    </>
  )
}

function IntakeKey({ value }: { value?: string }) {
  const { t } = useCopy()
  const [copied, set] = useState(false)
  const operation = useOperation()
  if (!value) return null
  return (
    <div>
      <small>
        {t(
          'Save the key in n8n Header Auth as X-Brain-Calendar before refreshing. Clear the clipboard after pasting.',
          'احفظ المفتاح قبل التحديث في n8n باسم X-Brain-Calendar في Header Auth. امسح الحافظة بعد اللصق.',
        )}
      </small>
      <div>
        <Button
          variant="secondary"
          disabled={operation.pending}
          onClick={() =>
            operation.run(async () => {
              await navigator.clipboard.writeText(value)
              set(true)
            })
          }
        >
          {t('Copy intake key', 'انسخ مفتاح الاستيراد')}
        </Button>
        {copied && <span role="status">{t('Copied', 'تم النسخ')}</span>}
      </div>
      <Feedback {...operation} />
    </div>
  )
}

type Submit = (action: 'status' | 'allow' | 'disconnect', id?: string) => void

function Permission({ status, submit }: { status: CalendarStatus; submit: Submit }) {
  const { t } = useCopy()
  if (status.state === 'unconfigured')
    return (
      <p role="status">
        {t('Owner setup required. Imports are off.', 'لازم تحدّد المالك الأول. الاستيراد متوقّف.')}
      </p>
    )
  if (status.state === 'off') return <SelectCalendar allow={(id) => submit('allow', id)} />
  return (
    <>
      {status.state === 'allowed' ? (
        <>
          <p role="status">
            {t('Imports allowed for calendar', 'الاستيراد مسموح للتقويم')}{' '}
            <bdi>{status.fingerprint}</bdi>
          </p>
          <IntakeKey value={status.key} />
        </>
      ) : (
        <p role="status">
          {t(
            'Permission unavailable. Disconnect before setting up again.',
            'الإذن مش متاح. افصل الربط قبل الإعداد من جديد.',
          )}
        </p>
      )}
      <small>
        {t(
          'Disconnect clears these plans and revokes the key. Stop the workflow separately in n8n.',
          'فصل الربط بيمسح الخطط دي وبيلغي المفتاح. وقّف التشغيل في n8n بشكل منفصل.',
        )}
      </small>
      <div>
        <Button variant="secondary" onClick={() => submit('disconnect')}>
          {t('Disconnect calendar', 'افصل التقويم')}
        </Button>
      </div>
    </>
  )
}

export function Calendar() {
  const { t } = useCopy()
  const [status, set] = useState<CalendarStatus>()
  const operation = useOperation()
  const submit: Submit = (action, id) =>
    operation.run(async () => {
      set(undefined)
      const calendar = id && (await fingerprint(id))
      set(await post<CalendarStatus>(calendarPath, { action, calendar }))
    })
  return (
    <details className="archive-line">
      <summary>{t('Google Calendar plans', 'خطط تقويم Google')}</summary>
      <fieldset className="archive-stack" disabled={operation.pending}>
        <p>
          {t(
            'Only planned times. No attendance, diary entries or chat access. Set up Google read access and check the schedule in n8n.',
            'مواعيد مخطّطة بس. من غير إثبات حضور أو كتابة يوميات أو استخدام في المحادثة. اضبط إذن القراءة من Google وراجع الجدولة في n8n.',
          )}
        </p>
        <div>
          <Button variant="secondary" onClick={() => submit('status')}>
            {t('Check imports', 'راجع الاستيراد')}
          </Button>
        </div>
        {status && <Permission status={status} submit={submit} />}
        {status?.state === 'allowed' && <Delivery view={status.view} />}
        <Feedback {...operation} />
      </fieldset>
    </details>
  )
}
