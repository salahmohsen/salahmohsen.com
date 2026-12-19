'use client'
import { useState } from 'react'
import { Button } from '@/components/arc/button/button'
import { Checkbox } from '@/components/arc/checkbox/checkbox'
import { invitationPath, type ChatDecision, type ChatInvitation } from '../model/invitation'
import { Feedback, useCopy, useOperation } from './desk'
import { post } from './requests'

const format = (locale: string) =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Africa/Cairo',
  })
const expiry = { en: format('en-GB'), ar: format('ar-EG') }

function Invitation({
  item,
  decide,
}: {
  item: ChatInvitation
  decide: (input: ChatDecision) => void
}) {
  const { t, n, ar } = useCopy()
  const [allowSuggestion, consent] = useState(false)
  const { review, agentId, status } = item
  const discover = item.mode === 'discover'
  const labels = {
    pending: t('Awaiting approval', 'في انتظار موافقتك'),
    active: t('Approved', 'تمت الموافقة'),
    ended: t('Ended', 'انتهت الدعوة'),
  }
  return (
    <section className="archive-stack archive-line">
      <h3>
        {t('Hermes · Private Telegram chat', 'هيرمس · محادثة تيليجرام خاصة')} <bdi>{item.chat}</bdi>
      </h3>
      <p role="status">
        {labels[status]} · {t('Expiry in Cairo', 'انتهاء الدعوة بتوقيت القاهرة')}{' '}
        <bdi>{expiry[ar ? 'ar' : 'en'].format(item.expires)}</bdi>
      </p>
      <p>
        {t('Search and read only these entries', 'البحث والقراءة في النصوص دي بس')} (
        {n(item.entryIds.length)})
      </p>
      <p>{item.entryIds.map(n).join(t(', ', '، '))}</p>
      {discover && status === 'pending' && (
        <Checkbox
          checked={allowSuggestion}
          onCheckedChange={(value) => consent(value === true)}
          label={t(
            'Also allow one Suggested discovery for my review',
            'اسمح كمان باقتراح احتمال واحد أراجعه بنفسي',
          )}
        />
      )}
      {discover && status === 'active' && (
        <p>{t('May suggest one discovery for review.', 'مسموح باقتراح احتمال واحد للمراجعة.')}</p>
      )}
      <div className="archive-row">
        {status === 'pending' && (
          <Button
            size="sm"
            disabled={discover && !allowSuggestion}
            onClick={() => decide({ action: 'approve', review, agentId, allowSuggestion })}
          >
            {discover
              ? t('Approve reading and suggestion', 'وافق على القراءة والاقتراح')
              : t('Approve reading', 'وافق على القراءة')}
          </Button>
        )}
        <Button
          size="sm"
          variant="secondary"
          onClick={() => decide({ action: 'withdraw', review, agentId })}
        >
          {status === 'pending' ? t('Decline', 'ارفض') : t('Close invitation', 'اقفل الدعوة')}
        </Button>
      </div>
    </section>
  )
}

export function ChatInvitations() {
  const { t } = useCopy()
  const [items, set] = useState<ChatInvitation[]>()
  const operation = useOperation()
  const decide = (input: ChatDecision) =>
    operation.run(async () => {
      set(await post<ChatInvitation[]>(invitationPath, input))
    })
  return (
    <div className="archive-stack">
      <div className="archive-row">
        <Button
          size="sm"
          variant="secondary"
          disabled={operation.pending}
          onClick={() => decide({ action: 'chats' })}
        >
          {items
            ? t('Refresh chat invitations', 'حدّث دعوات المحادثات')
            : t('Chat invitations', 'دعوات المحادثات')}
        </Button>
        <Feedback {...operation} />
      </div>
      {!operation.failed && items && (
        <fieldset disabled={operation.pending} className="archive-stack">
          {items.map((item) => (
            <Invitation key={item.review} item={item} decide={decide} />
          ))}
          {items.length === 0 && (
            <p role="status">
              {t('No verified Telegram chat is connected.', 'مفيش محادثة تيليجرام موثّقة متصلة.')}
            </p>
          )}
          <small>
            {t(
              'Hermes Desktop and T3 Code are disconnected. They cannot verify the current chat.',
              'هيرمس لسطح المكتب وT3 Code مش متصلين. التحقق من المحادثة الحالية غير متاح.',
            )}
          </small>
        </fieldset>
      )}
    </div>
  )
}
