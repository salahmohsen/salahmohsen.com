'use client'
import { useAuth, useLocale, usePayloadAPI } from '@payloadcms/ui'
import { useSyncExternalStore, useState, useTransition, type ReactNode } from 'react'
import type { CollectionSlug, DataFromCollectionSlug, Where } from 'payload'
import { Button } from '@/components/arc/button/button'
import '@/components/arc/foundation.css'
import './desk.css'

const subscribe = () => () => undefined
export function useOwnerSession() {
  const { user } = useAuth()
  const interactive = useSyncExternalStore(
    subscribe,
    () => true,
    () => false,
  )
  return interactive && user?.collection === 'users'
}

const terms: Record<string, string> = {
  diary: 'يوميات',
  reflection: 'تأمل',
  dream: 'حلم',
  note: 'ملاحظة',
  poem: 'قصيدة',
  correspondence: 'مراسلات',
  watched: 'مشاهدة',
  read: 'قراءة',
  rated: 'تقييم',
  listened: 'استماع',
  other: 'أخرى',
  manual: 'يدوي',
  work: 'العمل',
  episode: 'الحلقة',
  season: 'الموسم',
  self: 'الكاتب',
  source: 'المصدر',
  'external-person': 'شخص آخر',
  assert: 'تأكيد',
  lean: 'ميل',
  hunch: 'حدس',
  reject: 'رفض',
  exact: 'دقيق',
  month: 'شهر',
  year: 'سنة',
  circa: 'تقريبي',
  undated: 'بلا تاريخ',
  supports: 'يدعم',
  tension: 'تعارض',
  'evolves-from': 'تطوّر من',
  recurs: 'يتكرر',
  answers: 'يجيب',
  proposed: 'مقترح',
  confirmed: 'مؤكد',
  dismissed: 'مستبعد',
  incubating: 'قيد التطوير',
  ready: 'جاهز',
  unconfigured: 'غير مهيأ',
  disconnected: 'غير متصل',
  authorized: 'مرتبط',
  pending: 'قيد الانتظار',
  expired: 'منتهي',
  'denied-or-expired': 'مرفوض أو منتهي',
}

function dateOptions(precision?: string | null) {
  return {
    year: 'numeric',
    month: precision === 'year' ? undefined : 'short',
    day: precision === 'month' || precision === 'year' ? undefined : 'numeric',
    timeZone: 'UTC',
  } satisfies Intl.DateTimeFormatOptions
}

export const useCopy = () => {
  const ar = useLocale()?.code === 'ar'
  const locale = ar ? 'ar-EG' : 'en'
  const t = (en: string, arabic: string) => (ar ? arabic : en)
  return {
    ar,
    term: (key: string) => (ar ? (terms[key] ?? key) : key),
    t,
    n: (value: number) => value.toLocaleString(locale),
    day: (value?: string | null, precision?: string | null) => {
      if (!value || precision === 'undated') return t('Undated', 'بلا تاريخ')
      const date = new Date(value).toLocaleDateString(locale, dateOptions(precision))
      return precision === 'circa' ? '≈ ' + date : date
    },
  }
}

export function Desk({ children }: { children: ReactNode }) {
  const { ar } = useCopy()
  return (
    <section className="archive-desk" lang={ar ? 'ar' : 'en'} dir={ar ? 'rtl' : 'ltr'}>
      {children}
    </section>
  )
}

export function useOperation() {
  const [pending, start] = useTransition()
  const [failed, setFailed] = useState(false)
  const run = (work: () => Promise<void>) => {
    setFailed(false)
    start(async () => {
      try {
        await work()
      } catch {
        setFailed(true)
      }
    })
  }
  return { pending, run, failed }
}

export function Feedback({ failed, pending }: { failed: boolean; pending: boolean }) {
  const { t } = useCopy()
  if (failed)
    return (
      <p role="alert">
        {t(
          'Check access, settings and saved records before trying again.',
          'راجع الصلاحيات والإعدادات والسجلات المحفوظة قبل المحاولة مجددًا.',
        )}
      </p>
    )
  return pending ? <p role="status">{t('Working…', 'جارٍ التنفيذ…')}</p> : null
}

type ListProps<C extends CollectionSlug> = {
  collection: C
  where?: Where
  sort?: string
  limit?: number
  fields: string[]
  populate?: Record<string, unknown>
  children: (doc: DataFromCollectionSlug<C>) => ReactNode
}

function Pagination({
  page,
  totalPages,
  onPage,
}: {
  page: number
  totalPages: number
  onPage: (page: number) => void
}) {
  const { t, n } = useCopy()
  if (totalPages <= 1) return null
  return (
    <div className="archive-row">
      <Button type="button" variant="ghost" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        {t('Previous', 'السابق')}
      </Button>
      <span>
        {n(page)} / {n(totalPages)}
      </span>
      <Button
        type="button"
        variant="ghost"
        disabled={page >= totalPages}
        onClick={() => onPage(page + 1)}
      >
        {t('Next', 'التالي')}
      </Button>
    </div>
  )
}

function recordParams<C extends CollectionSlug>({
  where,
  sort,
  fields,
  populate,
  limit = 5,
}: ListProps<C>) {
  return {
    limit,
    sort,
    where,
    depth: populate ? 1 : 0,
    joins: false,
    populate,
    select: Object.fromEntries(fields.map((key) => [key, true])),
  }
}

export function Records<C extends CollectionSlug>(props: ListProps<C>) {
  const { collection, children } = props
  const { t } = useCopy()
  const params = recordParams(props)
  const [{ data, isError, isLoading }, { setParams }] = usePayloadAPI('/api/' + collection, {
    initialParams: params,
  })
  if (isError || isLoading) return <Feedback failed={isError} pending={isLoading} />
  const { docs, page, totalPages } = data as {
    docs: DataFromCollectionSlug<C>[]
    page: number
    totalPages: number
  }
  if (!docs.length) return <small>{t('Nothing here yet', 'لا توجد سجلات بعد')}</small>
  return (
    <div>
      {docs.map((doc) => (
        <div className="archive-line" key={doc.id}>
          {children(doc)}
        </div>
      ))}
      <Pagination
        page={page}
        totalPages={totalPages}
        onPage={(page) => setParams({ ...params, page })}
      />
    </div>
  )
}
