'use client'
import { Button } from '@/components/arc/button/button'
import { Switch } from '@/components/arc/switch/switch'
import type { Connection, Control } from '../model/conversation'
import type { WebCheck } from '../model/web-access'
import { useCopy } from './desk'

type Submit = (action: Control) => void

function LastCheck({ check }: { check?: WebCheck }) {
  const { t, ar } = useCopy()
  if (!check) return <small>{t('Not tested yet', 'لسه ما اختبرناش الاتصال')}</small>
  const { status, at } = check
  const result =
    status === 'connected'
      ? t('Connected', 'متصل')
      : status === 'credits_exhausted'
        ? t('Out of credits', 'الرصيد خلص')
        : status === 'rate_limited'
          ? t('Rate limited', 'وصلنا لحد الطلبات')
          : t('Connection failed', 'الاتصال فشل')
  return (
    <small role="status">
      {result} ·{' '}
      <bdi>{new Date(at).toLocaleString(ar ? 'ar-EG' : 'en-GB', { timeZone: 'Africa/Cairo' })}</bdi>
    </small>
  )
}

function Permissions({ item, submit }: { item: Connection; submit: Submit }) {
  const { t } = useCopy()
  const { environment, web, configured, granted } = item
  const label =
    environment === 'dashboard'
      ? t('Dashboard', 'لوحة التحكم')
      : t('Private Telegram', 'تيليجرام الخاص')
  return (
    <section aria-label={label} className="archive-line archive-stack">
      <h3>{label}</h3>
      {(['links', 'search'] as const).map((feature) => {
        const active = web?.[feature] ?? false
        return (
          <Switch
            key={feature}
            label={
              feature === 'links'
                ? t('Pasted link reading', 'قراءة الروابط المرسلة')
                : t('Web search', 'البحث على الويب')
            }
            checked={active}
            disabled={!granted || (!configured && !active)}
            onCheckedChange={(enabled) => submit({ action: 'web', environment, feature, enabled })}
          />
        )
      })}
      {configured && !granted && (
        <small>{t('Allow reading above first.', 'اسمح بالقراءة فوق الأول.')}</small>
      )}
    </section>
  )
}

export function WebAccess({
  items,
  submit,
  pending,
}: {
  items: Connection[]
  submit: Submit
  pending: boolean
}) {
  const { t } = useCopy()
  const [status] = items
  if (!status) return null
  return (
    <fieldset className="archive-stack" disabled={pending} aria-label="Firecrawl">
      <div className="archive-row">
        <h2>Firecrawl · {t('Web access', 'الوصول للويب')}</h2>
        <small role="status">
          {status.configured ? t('Configured', 'مُعدّ') : t('Not configured', 'غير مُعدّ')}
        </small>
        <Button
          variant="secondary"
          disabled={!status.configured}
          onClick={() => submit({ action: 'checkWeb' })}
        >
          {t('Test connection', 'اختبر الاتصال')}
        </Button>
        {status.configured && <LastCheck check={status.lastCheck} />}
      </div>
      <p>
        {t(
          'Firecrawl receives full pasted links or public search terms from your question. Keep private details out of both. Changing access ends the current conversation there.',
          'الروابط كاملة أو كلمات البحث العامة من سؤالك بتوصل لـ Firecrawl. خلّي التفاصيل الخاصة برا الاتنين. تغيير الإذن بينهي المحادثة الحالية في المكان ده.',
        )}
      </p>
      <div className="archive-columns">
        {items.map((item) => (
          <Permissions key={item.environment} item={item} submit={submit} />
        ))}
      </div>
    </fieldset>
  )
}
