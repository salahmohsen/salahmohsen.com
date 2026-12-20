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

function Verification({ device, time }: { device: Device; time: FormatTime }) {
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

type FormatTime = (value: number) => string

function ConnectionStatus({ status, time }: { status: Status; time: FormatTime }) {
  const { t, term } = useCopy()
  const timestamp = (label: string, value?: number) =>
    value && (
      <p>
        {label} {time(value)}
      </p>
    )
  return (
    <div role="status">
      <p>
        Trakt · <bdi>{term(status.state)}</bdi>
      </p>
      {timestamp(t('Check after', 'تحقق بعد'), status.nextPoll)}
      {timestamp(t('Last sync', 'آخر مزامنة'), status.last)}
      {timestamp(t('Full sync', 'مزامنة كاملة'), status.full)}
      <Holds review={status.review ?? []} missing={status.missing ?? []} />
    </div>
  )
}

function AuthorizationProgress({
  device,
  pending,
  time,
  poll,
}: {
  device?: Device
  pending: boolean
  time: FormatTime
  poll: () => void
}) {
  const { t } = useCopy()
  return (
    <>
      {device && <Verification device={device} time={time} />}
      {(device ?? pending) && (
        <div>
          <Button type="button" onClick={poll}>
            {t('Check authorization', 'تحقق من الربط')}
          </Button>
        </div>
      )}
    </>
  )
}

function Authorization({ refresh }: { refresh: () => void }) {
  const { t, ar } = useCopy()
  const [device, setDevice] = useState<Device>()
  const [status, setStatus] = useState<Status>()
  const operation = useOperation()
  const time = (value: number) =>
    new Date(value).toLocaleString(ar ? 'ar-EG' : 'en', { timeZone: 'Africa/Cairo' })
  const check = (action: 'status' | 'poll' | 'disconnect') =>
    operation.run(async () => {
      if (action === 'disconnect') refresh()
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
        {(status?.state === 'authorized' || status?.state === 'pending' || device) && (
          <Button type="button" variant="secondary" onClick={() => check('disconnect')}>
            {t('Disconnect locally', 'افصل الربط هنا')}
          </Button>
        )}
      </div>
      <small>
        {t(
          'Status shows the saved session and past syncs. Authorization replaces the session. Enter the code only on Trakt. Times are in Cairo.',
          'الحالة بتعرض الجلسة المحفوظة والمزامنات السابقة. الربط يستبدل الجلسة. أدخل الرمز في Trakt فقط. التوقيت للقاهرة.',
        )}
      </small>
      <AuthorizationProgress
        device={device}
        pending={status?.state === 'pending'}
        time={time}
        poll={() => check('poll')}
      />
      {status && <ConnectionStatus status={status} time={time} />}
      <Feedback {...operation} />
    </fieldset>
  )
}

type Preview = ProviderReport & { approval: string }

export function Trakt({ refresh }: { refresh: () => void }) {
  const { t } = useCopy()
  const operation = useOperation()
  const [result, set] = useState<{ report: Preview; applied: boolean }>()
  const sync = (apply: boolean) =>
    operation.run(async () => {
      set(undefined)
      const report = await provider<Preview>({
        action: 'sync',
        full: true,
        apply,
        approval: apply ? result?.report.approval : undefined,
      })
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
