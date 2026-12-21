'use client'
import { useDocumentInfo, useFormModified, useFormProcessing } from '@payloadcms/ui'
import { useEffect, useState } from 'react'
import { Button } from '@/components/arc/button/button'
import { processingPath, type ProcessingStatus } from '../model/processing'
import { useCopy } from './desk'
import { post } from './requests'

const labels: Record<ProcessingStatus, [string, string]> = {
  unknown: ['Processing status unknown', 'حالة المعالجة مش معروفة'],
  excluded: ['Outside automatic processing', 'النسخة دي برّه المعالجة التلقائية'],
  eligible: ['Eligible for automatic processing', 'النسخة دي ينفع تتعالج تلقائيًا'],
  complete: ['Processing complete', 'المعالجة خلصت'],
  reserved: ['Reserved for processing', 'النسخة دي اتحجزت للمعالجة'],
  attempted: [
    'Processing was reserved. Outcome unknown.',
    'كان فيه حجز للمعالجة والنتيجة مش معروفة',
  ],
  held: ['Processing on hold at the attempt limit', 'المعالجة متوقفة عشان وصلنا لحد المحاولات'],
  paused: ['Automatic processing paused', 'المعالجة التلقائية متوقفة مؤقتًا'],
  limit: ['Daily processing limit reached', 'وصلنا لحد المعالجة اليومي'],
}

function SavedStatus({ id, updatedAt }: { id: number; updatedAt: string }) {
  const { t } = useCopy()
  const [status, setStatus] = useState<ProcessingStatus>()
  const [check, refresh] = useState(0)
  useEffect(() => {
    const request = new AbortController()
    const { signal } = request
    void post<{ status: ProcessingStatus }>(processingPath, { id, updatedAt }, signal).then(
      (result) => {
        if (!signal.aborted) setStatus(result.status)
      },
      () => {
        if (!signal.aborted) setStatus('unknown')
      },
    )
    return () => request.abort()
  }, [id, updatedAt, check])
  return (
    <div className="archive-row">
      <span role="status" aria-busy={!status}>
        {t('Last check', 'آخر فحص')} · {status ? t(...labels[status]) : t('Checking…', 'بنتأكّد…')}
      </span>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={!status}
        onClick={() => {
          setStatus(undefined)
          refresh(check + 1)
        }}
      >
        {t('Refresh status', 'حدّث الحالة')}
      </Button>
    </div>
  )
}

export function EntryProcessing() {
  const { id, data, isStale } = useDocumentInfo()
  const modified = useFormModified()
  const saving = useFormProcessing()
  if (isStale || modified || saving || data?.id !== Number(id) || !data.updatedAt) return null
  return <SavedStatus key={id + ':' + data.updatedAt} id={data.id} updatedAt={data.updatedAt} />
}
