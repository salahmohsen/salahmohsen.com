'use client'
import { usePayloadAPI } from '@payloadcms/ui'
import { BookOpen, Layers, Search } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/arc/button/button'
import { browsePath, type Writing } from '../model/browse'
import { readingPath, type BookMark, type Original } from '../model/reading'
import { post } from './requests'
import { CaptureForm, type Target } from './capture'
import { Desk, Feedback, useCopy, useOperation, useOwnerSession } from './desk'
import { Library, Activity, useBrowse, BrowseWriting } from './library'
import { Review, Paths } from './paths'
import { Reader } from './reader'
import { Lead, WritingRows, type Reading } from './writing'

type View = 'home' | 'browse' | 'diary' | 'all' | 'library' | 'review' | 'inquiries' | 'projects'
type Nav = { view: View; go: (view: View) => void }
function Heading({ view, go }: Nav) {
  const { ar, t } = useCopy()
  const date = new Date().toLocaleDateString(ar ? 'ar-EG' : 'en-GB', {
    dateStyle: 'full',
    timeZone: 'Africa/Cairo',
  })
  return (
    <header className="desk-bar">
      <div>
        <small>
          {date} · {t('Cairo', 'القاهرة')}
        </small>
        <h1>{t('Your desk', 'مكتبك')}</h1>
      </div>
      <nav className="archive-row" aria-label={t('Workspace', 'مساحة العمل')}>
        <Button
          size="sm"
          variant="ghost"
          aria-pressed={view === 'inquiries'}
          onClick={() => go('inquiries')}
        >
          {t('Inquiries', 'الأسئلة')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-pressed={view === 'projects'}
          onClick={() => go('projects')}
        >
          {t('Projects', 'المشروعات')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-pressed={view === 'review'}
          onClick={() => go('review')}
        >
          <Layers size={16} />
          {t('Review', 'المراجعة')}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-pressed={view === 'browse'}
          onClick={() => go('browse')}
        >
          <Search size={16} />
          {t('Browse archive', 'تصفّح الأرشيف')}
        </Button>
      </nav>
    </header>
  )
}
function Sections({ view, go }: Nav) {
  const { t } = useCopy()
  return (
    <nav className="archive-row" aria-label={t('Browse', 'تصفّح')}>
      <Button size="sm" variant="ghost" aria-pressed={view === 'home'} onClick={() => go('home')}>
        {view === 'home' ? t('Recent writing', 'أحدث النصوص') : t('Back to desk', 'ارجع للمكتب')}
      </Button>
      <Button size="sm" variant="ghost" aria-pressed={view === 'diary'} onClick={() => go('diary')}>
        {t('Diary only', 'اليوميات فقط')}
      </Button>
      <Button size="sm" variant="ghost" aria-pressed={view === 'all'} onClick={() => go('all')}>
        {t('All activity', 'كل الأنشطة')}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        aria-pressed={view === 'library'}
        onClick={() => go('library')}
      >
        <BookOpen size={16} />
        {t('Library', 'المكتبة')}
      </Button>
    </nav>
  )
}
function useReader() {
  const [book, open] = useState<BookMark>()
  const [point, hold] = useState<Writing>()
  const [cover, select] = useState<Reading['cover']>()
  const position = useRef<{ y: number; node: Element | null }>(null)
  const pane = useRef<HTMLDivElement>(null)
  const operation = useOperation()
  useLayoutEffect(() => {
    if (!position.current) return
    const { y, node } = position.current
    const target = book ? pane.current?.querySelector('button') : node
    if (target instanceof HTMLElement) target.focus({ preventScroll: true })
    window.scrollTo({ top: book ? 0 : y, behavior: 'instant' })
  }, [book])
  const read = (item: Writing) => {
    if (operation.pending) return
    position.current = { node: document.activeElement, y: window.scrollY }
    operation.run(async () => {
      const original = await post<Original>(readingPath, { entry: item.id, compare: false })
      open({ original, item })
    })
  }
  return {
    point,
    reading: { read, cover },
    operation,
    book,
    reader: book && (
      <div ref={pane}>
        <Reader
          book={book}
          actions={{
            back: () => open(undefined),
            hold,
            cover: (url) => select({ id: book.item.id, url }),
          }}
        />
      </div>
    ),
  }
}

function useWorkspace() {
  const [view, set] = useState<View>('home')
  const [capturing, showCapture] = useState(false)
  const [target, pick] = useState<Target | null>(null)
  const [revision, bump] = useState(0)
  const browse = useBrowse()
  const [{ data, isLoading, isError }, { setParams }] = usePayloadAPI('/api' + browsePath)
  const items: Writing[] = data?.items ?? []
  const go = (next: View) => {
    if (next === view) return
    showCapture(false)
    set(next)
    if (next === 'diary') browse.search({ kind: 'diary' })
    if (next === 'all' || next === 'browse') browse.search({})
    requestAnimationFrame(() =>
      document
        .getElementById(next === 'home' ? 'archive-capture' : 'desk-content')
        ?.focus({ preventScroll: true }),
    )
  }
  const choose = (next: Target | null) => {
    pick(next)
    if (next) showCapture(true)
    if (next)
      requestAnimationFrame(() =>
        document.querySelector<HTMLTextAreaElement>('#archive-capture textarea')?.focus(),
      )
  }
  const refresh = () => {
    bump((n) => n + 1)
    setParams({ revision: revision + 1 })
    if (['diary', 'all', 'browse'].includes(view)) browse.search(browse.filter)
  }
  return {
    showWriting: view === 'home' || capturing,
    nav: { view, go },
    capture: { target, choose, refresh },
    revision,
    browse,
    items,
    isError,
    isLoading,
  }
}

type WorkspaceState = ReturnType<typeof useWorkspace>
function CurrentWriting({
  state,
  reading,
  point,
}: {
  state: WorkspaceState
  reading: Reading
  point?: Writing
}) {
  const { t } = useCopy()
  const { showWriting, nav, capture, items, isError, isLoading } = state
  const lead = point ?? items[0]
  const label = point
    ? t('Return point · this tab', 'نقطة الرجوع · التبويب ده')
    : t('Latest writing', 'أحدث نص')
  return (
    <div hidden={!showWriting} className="archive-workspace">
      <CaptureForm {...capture} />
      {nav.view === 'home' && lead ? (
        <Lead item={lead} reading={reading} label={label} />
      ) : (
        <Feedback pending={isLoading} failed={isError} />
      )}
    </div>
  )
}
function Workspace() {
  const { point, reading, operation, book, reader } = useReader()
  const state = useWorkspace()
  const { nav, capture, revision, browse, items } = state
  const { view } = nav
  return (
    <>
      <div hidden={Boolean(book)} className="archive-stack">
        <Heading {...nav} />
        <CurrentWriting state={state} reading={reading} point={point} />
        <Sections {...nav} />
        <Feedback {...operation} />
        <div tabIndex={-1} id="desk-content" className="archive-stack">
          {view === 'home' && (
            <WritingRows reading={reading} items={point ? items : items.slice(1)} />
          )}
          {view === 'library' && <Library choose={capture.choose} />}
          {['diary', 'browse', 'all'].includes(view) && (
            <BrowseWriting key={view} browse={browse} reading={reading} />
          )}
          {view === 'all' && (
            <Activity key={revision} choose={capture.choose} refresh={capture.refresh} />
          )}
          {view === 'review' && <Review />}
          {(view === 'projects' || view === 'inquiries') && <Paths section={view} />}
        </div>
      </div>
      {reader}
    </>
  )
}
export function WritingDesk() {
  const owner = useOwnerSession()
  return owner ? (
    <Desk>
      <Workspace />
    </Desk>
  ) : null
}
