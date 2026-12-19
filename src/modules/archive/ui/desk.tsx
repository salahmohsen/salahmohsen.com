'use client'
import { DirectionProvider } from '@radix-ui/react-direction'
import { useAuth, useLocale } from '@payloadcms/ui'
import { stringify } from 'qs-esm'
import { useEffect, useSyncExternalStore, useState, useTransition, type ReactNode } from 'react'
import type { CollectionSlug, DataFromCollectionSlug, Where } from 'payload'
import { Button } from '@/components/arc/button/button'
import '@/shared/ui/theme/fonts.css'
import './desk.css'
import './desk-layout.css'
import './reading.css'
import './desk-fields.css'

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

const english: Record<string, string> = {
  self: 'Writer’s own words',
  source: 'Quoted source',
  'external-person': 'Other speaker',
  assert: 'Passage states the idea',
  lean: 'Passage leans toward the idea',
  hunch: 'Passage suggests a possibility',
  reject: 'Passage argues against the idea',
  exact: 'Exact date',
  circa: 'Approximate date',
  month: 'Month known',
  year: 'Year known',
  'evolves-from': 'Develops from',
  'in-progress': 'In progress',
}
const terms: Record<string, string> = {
  open: 'مفتوح',
  paused: 'متوقف',
  closed: 'مغلق',
  planned: 'مخطط',
  active: 'نشط',
  completed: 'مكتمل',
  archived: 'مؤرشف',
  unknown: 'غير معروف',
  book: 'كتاب',
  series: 'مسلسل',
  film: 'فيلم',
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
  self: 'بصوت الكاتب',
  source: 'المصدر',
  'external-person': 'شخص آخر',
  assert: 'المقطع بيؤكّد الفكرة',
  lean: 'المقطع بيميل للفكرة',
  hunch: 'المقطع بيطرح احتمال',
  reject: 'المقطع بيعترض على الفكرة',
  exact: 'تاريخ محدد',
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
    term: (key: string) => (ar ? terms : english)[key] ?? key,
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
    <DirectionProvider dir={ar ? 'rtl' : 'ltr'}>
      <section className="archive-desk" lang={ar ? 'ar' : 'en'} dir={ar ? 'rtl' : 'ltr'}>
        {children}
      </section>
    </DirectionProvider>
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

export function Pagination({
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

function useRecords<C extends CollectionSlug>(props: ListProps<C>) {
  const { collection } = props
  const [current, onPage] = useState(1)
  const body = stringify({ ...recordParams(props), page: current, locale: useLocale()?.code })
  const [result, set] = useState<{
    body: string
    data?: { docs: DataFromCollectionSlug<C>[]; page: number; totalPages: number }
  }>()
  useEffect(() => {
    const controller = new AbortController()
    const run = async () => {
      const response = await fetch('/api/' + collection, {
        method: 'POST',
        redirect: 'error',
        cache: 'no-store',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Payload-HTTP-Method-Override': 'GET',
        },
        body,
      })
      if (!response.ok) throw new Error('Unavailable')
      const data = await response.json()
      return data
    }
    void run()
      .then((data) => {
        if (!controller.signal.aborted) set({ body, data })
      })
      .catch(() => {
        if (!controller.signal.aborted) set({ body })
      })
    return () => controller.abort()
  }, [body, collection])
  return { pending: result?.body !== body, data: result?.data, onPage }
}
export function Records<C extends CollectionSlug>(props: ListProps<C>) {
  const { children } = props
  const { t } = useCopy()
  const { data, pending, onPage } = useRecords(props)
  if (pending || !data) return <Feedback pending={pending} failed={!pending} />
  const { docs, page, totalPages } = data
  if (!docs.length) return <small>{t('Nothing here yet', 'لا توجد سجلات بعد')}</small>
  return (
    <div>
      {docs.map((doc) => (
        <div className="archive-line" key={doc.id}>
          {children(doc)}
        </div>
      ))}
      <Pagination page={page} totalPages={totalPages} onPage={onPage} />
    </div>
  )
}
