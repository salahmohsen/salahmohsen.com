'use client'
import { useEffect, useState } from 'react'
import { Button } from '@/components/arc/button/button'
import { Checkbox } from '@/components/arc/checkbox/checkbox'
import { conversationPath, type Connection, type Control } from '../model/conversation'
import { Feedback, useCopy, useOperation } from './desk'
import { post, provider } from './requests'
import { Trakt } from './trakt'
import { Conversation } from './conversation'
import { Calendar } from './calendar'

type Place = 'conversation' | 'integrations'
type Controls = { view: Place; go: (to: Place) => void; refresh: () => void }

function Access({ item, submit }: { item: Connection; submit: (action: Control) => void }) {
  const { ar, t } = useCopy()
  const { environment, available, granted } = item
  const [diaries, set] = useState(granted === 'with-diaries')
  const scope = diaries ? 'with-diaries' : 'writing'
  const label =
    environment === 'dashboard'
      ? t('This dashboard', 'لوحة التحكم')
      : t('Private Telegram', 'تيليجرام الخاص')
  const time = new Date(item.checkedAt).toLocaleTimeString(ar ? 'ar-EG' : 'en-GB', {
    timeZone: 'Africa/Cairo',
  })
  return (
    <section aria-label={label} className="archive-line archive-stack">
      <div>
        <h3>{label}</h3>
        <small>
          {available
            ? t('Broker verified', 'تم التحقق من الاتصال')
            : t('Broker unavailable', 'الاتصال غير متاح')}{' '}
          · {t('Checked', 'آخر تحقق')} <bdi>{time}</bdi>
        </small>
      </div>
      <p>
        {granted
          ? granted === 'with-diaries'
            ? t('Read access includes diaries.', 'القراءة تشمل اليوميات.')
            : t('Read access excludes diaries.', 'القراءة لا تشمل اليوميات.')
          : t('No ongoing access.', 'مفيش إذن قراءة مستمر.')}
      </p>
      {environment === 'telegram' && (
        <small>
          {t(
            'In private mode, send a new message to verify the chat. Telegram carries your questions and answers.',
            'في الوضع الخاص، ابعت رسالة جديدة لتأكيد المحادثة. الأسئلة والردود بتعدّي عن طريق تيليجرام.',
          )}
        </small>
      )}
      {available && (
        <Checkbox
          label={t('Include sensitive diaries', 'اسمح بقراءة اليوميات الحساسة')}
          checked={diaries}
          onCheckedChange={(v) => set(v === true)}
        />
      )}
      <div className="archive-row">
        {available && (
          <Button
            variant="secondary"
            disabled={granted === scope}
            onClick={() => submit({ action: 'grant', environment, scope })}
          >
            {granted ? t('Update access', 'عدّل الإذن') : t('Allow reading', 'اسمح بالقراءة')}
          </Button>
        )}
        {granted && (
          <Button variant="secondary" onClick={() => submit({ action: 'disconnect', environment })}>
            {t('Disconnect', 'افصل الربط')}
          </Button>
        )}
      </div>
    </section>
  )
}

function Books() {
  const { t } = useCopy()
  const operation = useOperation()
  const [status, set] = useState<{ configured: boolean; enabled: boolean }>()
  const check = (enabled?: boolean) =>
    operation.run(async () => set(await provider({ action: 'books', enabled })))
  return (
    <details className="archive-line">
      <summary>Google Books</summary>
      <fieldset className="archive-stack" disabled={operation.pending}>
        <p>
          {t(
            'Search uses a configured key. Only an external search sends your query. Check status reads local settings only.',
            'البحث بيستخدم مفتاح مُعدّ مسبقًا. البحث الخارجي بس هو اللي بيبعت كلمات البحث. حالة الاتصال بتعرض الإعدادات المحلية بس.',
          )}
        </p>
        {status && (
          <p role="status">
            {!status.configured
              ? t('Not configured', 'غير مُعدّ')
              : status.enabled
                ? t('Search enabled', 'البحث متاح')
                : t('Search disabled', 'البحث متوقّف')}
          </p>
        )}
        <div className="archive-row">
          <Button variant="secondary" onClick={() => check()}>
            {t('Check status', 'حالة الاتصال')}
          </Button>
          {status?.configured && (
            <Button variant="secondary" onClick={() => check(!status.enabled)}>
              {status.enabled ? t('Disable search', 'أوقف البحث') : t('Enable search', 'فعّل البحث')}
            </Button>
          )}
        </div>
        <Feedback {...operation} />
      </fieldset>
    </details>
  )
}

function useConnections() {
  const [items, set] = useState<Connection[]>()
  const [error, fail] = useState(false)
  const op = useOperation()
  useEffect(() => {
    let present = true
    post<Connection[]>(conversationPath, { action: 'status' }).then(
      (data) => {
        if (present) set(data)
      },
      () => {
        if (present) fail(true)
      },
    )
    return () => {
      present = false
    }
  }, [])
  const submit = (input: Control) =>
    op.run(async () => {
      set(await post<Connection[]>(conversationPath, input))
      fail(false)
    })
  const failed = error || op.failed
  const desk = items?.find((item) => item.environment === 'dashboard')
  const ready = desk?.available && desk.granted && !failed
  return { desk, ready, items, failed, submit, loading: op.pending || (!items && !failed) }
}
function Start({ go, available }: { go: Controls['go']; available?: boolean }) {
  const { t } = useCopy()
  return (
    <div className="archive-stack">
      <p>
        {available
          ? t('Allow dashboard reading to start.', 'اسمح بالقراءة من لوحة التحكم عشان تبدأ.')
          : t('Private conversation is unavailable.', 'المحادثة الخاصة مش متاحة حاليًا.')}
      </p>
      <div>
        <Button variant="secondary" onClick={() => go('integrations')}>
          {t('Manage access', 'إدارة الصلاحيات')}
        </Button>
      </div>
    </div>
  )
}
export function Connections({ view, go, refresh }: Controls) {
  const { t } = useCopy()
  const { desk, ready, items, failed, submit, loading } = useConnections()
  if (view === 'conversation' && ready) return <Conversation />
  return (
    <section className="archive-stack">
      <div className="archive-row">
        <h2>
          {view === 'conversation' ? t('Conversation', 'محادثة') : t('Integrations', 'الربط')}
        </h2>
        <Button
          variant="ghost"
          size="sm"
          disabled={loading}
          onClick={() => submit({ action: 'status' })}
        >
          {t('Refresh', 'تحديث')}
        </Button>
      </div>
      <Feedback failed={failed} pending={loading} />
      {view === 'conversation' ? (
        items && !failed && <Start go={go} available={desk?.available} />
      ) : (
        <>
          <p>
            {t(
              'Reading covers current and future notes, reflections and poems until you disconnect. ChatGPT receives your question and selected passages. No writing is saved.',
              'الإذن يشمل الملاحظات والتأملات والشعر الحالي والجديد لحد ما تفصل الربط. سؤالك والمقاطع المختارة بتوصل لـ ChatGPT. المحادثة مش بتتحفظ هنا.',
            )}
          </p>
          {!failed && (
            <fieldset disabled={loading} className="archive-columns">
              {items?.map((item) => (
                <Access key={item.environment + item.granted} item={item} submit={submit} />
              ))}
            </fieldset>
          )}
          <small>
            {t(
              'Hermes Desktop and T3 Code are disconnected. They cannot verify the private chat.',
              'هيرمس لسطح المكتب وT3 Code مش متصلين. التحقق من خصوصية المحادثة غير متاح.',
            )}
          </small>
          <h2>{t('Library', 'المكتبة')}</h2>
          <Trakt refresh={refresh} />
          <Books />
          <h2>{t('Plans', 'الخطط')}</h2>
          <Calendar />
        </>
      )}
    </section>
  )
}
