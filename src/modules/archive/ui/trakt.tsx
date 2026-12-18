'use client'
import { provider } from './requests'
import { useState } from 'react'
import { Button } from '@/components/arc/button/button'
import type { ProviderReport } from '../model/provider-request'
import { Feedback, useCopy, useOperation } from './desk'
import { Holds, Report } from './report'

type Device = { userCode: string; verificationUrl: string; expiresAt: number; interval: number }
type Status = {
  state: string
  last?: number
  full?: number
  nextPoll?: number
  review?: ProviderReport['review']
  missing?: number[]
}

function Verification({ device, time }: { device: Device; time: (value: number) => string }) {
  const { t, n } = useCopy()
  return (
    <div>
      <a href={device.verificationUrl} target="_blank" rel="noreferrer">
        {t('Verify on Trakt', 'تحقق على Trakt')}
      </a>{' '}
      <bdi>{device.userCode}</bdi>
      <p>
        {t('Expires', 'ينتهي')} {time(device.expiresAt)} · {t('Check after', 'تحقق بعد')}{' '}
        {n(device.interval)} {t('seconds', 'ثوانٍ')}
      </p>
    </div>
  )
}

function Authorization({ refresh }: { refresh: () => void }) {
  const { t, ar, term } = useCopy()
  const [device, setDevice] = useState<Device>()
  const [status, setStatus] = useState<Status>()
  const operation = useOperation()
  const time = (value: number) =>
    new Date(value).toLocaleString(ar ? 'ar-EG' : 'en', { timeZone: 'Africa/Cairo' })
  const check = (action: 'status' | 'poll') =>
    operation.run(async () => {
      const result = await provider<Status>({ action })
      setStatus(result)
      if (result.state !== 'pending') setDevice(undefined)
    })
  const begin = () =>
    operation.run(async () => {
      setDevice(undefined)
      setStatus(undefined)
      refresh()
      setDevice(await provider<Device>({ action: 'begin' }))
    })
  return (
    <fieldset disabled={operation.pending} className="archive-stack">
      <div className="archive-row">
        <Button type="button" variant="secondary" onClick={() => check('status')}>
          {t('Check status', 'حالة الاتصال')}
        </Button>
        <Button type="button" variant="secondary" onClick={begin}>
          {t('Authorize Trakt', 'اربط Trakt')}
        </Button>
      </div>
      <small>
        {t(
          'Authorization replaces the current session. Enter the code only on Trakt. Times are in Cairo.',
          'الربط يستبدل الجلسة الحالية. أدخل الرمز في Trakt فقط. التوقيت للقاهرة.',
        )}
      </small>
      {device && <Verification device={device} time={time} />}
      {(device ?? status?.state === 'pending') && (
        <div>
          <Button type="button" onClick={() => check('poll')}>
            {t('Check authorization', 'تحقق من الربط')}
          </Button>
        </div>
      )}
      {status && (
        <div role="status">
          <p>
            Trakt · <bdi>{term(status.state)}</bdi>
          </p>
          {status.nextPoll && (
            <p>
              {t('Check after', 'تحقق بعد')} {time(status.nextPoll)}
            </p>
          )}
          {status.last && (
            <p>
              {t('Last sync', 'آخر مزامنة')} {time(status.last)}
            </p>
          )}
          {status.full && (
            <p>
              {t('Full sync', 'مزامنة كاملة')} {time(status.full)}
            </p>
          )}
          <Holds review={status.review ?? []} missing={status.missing ?? []} />
        </div>
      )}
      <Feedback {...operation} />
    </fieldset>
  )
}

export function Trakt({ refresh }: { refresh: () => void }) {
  const { t } = useCopy()
  const operation = useOperation()
  const [result, set] = useState<{ report: ProviderReport; applied: boolean }>()
  const sync = (apply: boolean) =>
    operation.run(async () => {
      set(undefined)
      const report = await provider<ProviderReport>({ action: 'sync', full: true, apply })
      set({ report, applied: apply })
      if (apply) refresh()
    })
  return (
    <details className="archive-line">
      <summary>{t('Trakt watches and ratings', 'مشاهدات وتقييمات Trakt')}</summary>
      <div className="archive-stack">
        <Authorization refresh={() => set(undefined)} />
        <p>
          {t(
            'Preview reads Trakt and may renew authorization. Apply fetches again and saves works, encounters and sync progress. No entries are created.',
            'المعاينة تقرأ من Trakt وقد تجدد الربط. التطبيق يجلب مجددًا ويحفظ الأعمال واللقاءات وتقدّم المزامنة دون إنشاء نصوص.',
          )}
        </p>
        <fieldset disabled={operation.pending} className="archive-stack">
          <div>
            <Button type="button" variant="secondary" onClick={() => sync(false)}>
              {t('Preview full sync', 'عاين المزامنة الكاملة')}
            </Button>
          </div>
          {result && (
            <>
              <h3>
                {result.applied ? t('Sync complete', 'تمت المزامنة') : t('Preview', 'معاينة')}
              </h3>
              <Report report={result.report} sync />
              {!result.applied && (
                <div>
                  <Button type="button" onClick={() => sync(true)}>
                    {t('Apply full sync', 'طبّق المزامنة الكاملة')}
                  </Button>
                </div>
              )}
            </>
          )}
          <Feedback {...operation} />
        </fieldset>
      </div>
    </details>
  )
}
