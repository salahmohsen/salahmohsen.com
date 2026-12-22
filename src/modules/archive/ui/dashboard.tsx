'use client'
import { usePayloadAPI } from '@payloadcms/ui'
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react'
import { Heading, Sections, type View } from './desk-navigation'
import { browsePath, chosenCover, type Writing, type Shelf } from '../model/browse'
import { readingPath, type BookMark, type Original } from '../model/reading'
import { post } from './requests'
import { CaptureForm, type Target } from './capture'
import { Desk, Feedback, useOperation, useOwnerSession } from './desk'
import { Library, Activity, BrowseWriting } from './library'
import { useBrowse } from './use-browse'
import { Connections } from './integrations'
import { Discoveries } from './discoveries'
import { Review, Paths } from './paths'
import { Reader } from './reader'
import { SourceReader } from './source-reader'
import { Lead, EmptyWriting, WritingRows, type Reading } from './writing'

function focusWithoutScroll(target?: Element | null) {
  if (target instanceof HTMLElement) target.focus({ preventScroll: true })
}
function useReader() {
  const [book, open] = useState<BookMark>()
  const [point, hold] = useState<Writing>()
  const [cover, select] = useState<Reading['cover']>()
  const opening = useRef(false)
  const position = useRef<{ y: number; node: Element | null }>(null)
  const pane = useRef<HTMLDivElement>(null)
  const operation = useOperation()
  useLayoutEffect(() => {
    if (!position.current) return
    const { y, node } = position.current
    const target = book ? pane.current?.querySelector('button') : node
    focusWithoutScroll(target)
    window.scrollTo({ top: book ? 0 : y, behavior: 'instant' })
  }, [book])
  const read = (item: Writing) => {
    if (opening.current) return
    position.current = { node: document.activeElement, y: window.scrollY }
    operation.run(async () => {
      opening.current = true
      try {
        const original = await post<Original>(readingPath, { entry: item.id, compare: false })
        open({ original, item })
      } finally {
        opening.current = false
      }
    })
  }
  return {
    point,
    refreshPin: () => {
      if (!point) return
      operation.run(async () => {
        const { items } = await post<Shelf>(browsePath, { pin: point.id })
        hold((current) => (current === point ? items[0] : current))
      })
    },
    reading: { read, cover },
    operation,
    book,
    reader: book && (
      <div ref={pane}>
        <Reader
          book={book}
          actions={{
            pinned: point?.id === book.item.id,
            preview: chosenCover(cover, book.item),
            back: () => open(undefined),
            hold: (item) =>
              hold({ ...item, photos: book.original.images.map((image) => image.src) }),
            cover: (url) => select({ id: book.item.id, url }),
          }}
        />
      </div>
    ),
  }
}

function useWorkspace(refreshPin: () => void) {
  const [view, set] = useState<View>('home')
  const [capturing, showCapture] = useState(false)
  const [target, pick] = useState<Target | null>(null)
  const [revision, bump] = useState(0)
  const version = useRef(0)
  const browse = useBrowse()
  const [{ data, isLoading, isError }, { setParams }] = usePayloadAPI('/api' + browsePath)
  const items: Writing[] = data?.items ?? []
  const go = (next: View) => {
    if (next === view) return
    showCapture(false)
    pick(null)
    set(next)
    if (next === 'diary') browse.search({ kind: 'diary' })
    if (['all', 'browse'].includes(next)) browse.search({})
  }
  const choose = (next: Target | null) => {
    pick(next)
    if (!next) return
    showCapture(true)
    requestAnimationFrame(() =>
      document.querySelector<HTMLTextAreaElement>('#archive-capture textarea')?.focus(),
    )
  }
  const refreshWriting = () => {
    setParams({ revision: ++version.current })
    refreshPin()
    if (['diary', 'all', 'browse'].includes(view)) browse.refresh()
  }
  const refresh = () => {
    bump((n) => n + 1)
    refreshWriting()
  }
  const onReturn = useEffectEvent(refreshWriting)
  useEffect(() => {
    const focus = () => onReturn()
    window.addEventListener('focus', focus)
    return () => window.removeEventListener('focus', focus)
  }, [])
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
  const { showWriting, nav, capture, items, isError, isLoading } = state
  const lead = nav.view === 'home' ? (point ?? items[0]) : undefined
  return (
    <div hidden={!showWriting} className="archive-workspace">
      <CaptureForm {...capture} />
      {lead ? (
        <Lead item={lead} reading={reading} pinned={Boolean(point)} />
      ) : (
        <Feedback pending={isLoading} failed={isError} />
      )}
    </div>
  )
}
function RecentWriting({
  items,
  reading,
  point,
}: {
  items: Writing[]
  reading: Reading
  point?: Writing
}) {
  const lead = point ?? items[0]
  const recent = items.filter((item) => item.id !== lead?.id)
  return recent.length ? (
    <WritingRows reading={reading} items={recent} />
  ) : (
    <EmptyWriting hasLead={Boolean(lead)} />
  )
}
function Content({
  state,
  reading,
  point,
}: {
  state: WorkspaceState
  reading: Reading
  point?: Writing
}) {
  const {
    nav: { view },
    capture,
    revision,
    browse,
  } = state
  const writing = <BrowseWriting key={view} browse={browse} reading={reading} />
  const sections = {
    home: !state.isLoading && !state.isError && (
      <RecentWriting items={state.items} reading={reading} point={point} />
    ),
    library: <Library choose={capture.choose} />,
    diary: <BrowseWriting key="diary" browse={browse} reading={reading} diaryOnly />,
    browse: writing,
    all: (
      <>
        {writing}
        <Activity key={revision} choose={capture.choose} refresh={capture.refresh} />
      </>
    ),
    conversation: <Connections view="conversation" go={state.nav.go} refresh={capture.refresh} />,
    integrations: <Connections view="integrations" go={state.nav.go} refresh={capture.refresh} />,
    discoveries: <Discoveries />,
    review: <Review />,
    projects: <Paths section="projects" />,
    inquiries: <Paths section="inquiries" />,
  }
  return sections[view]
}
function Workspace() {
  const { point, refreshPin, reading, operation, book, reader } = useReader()
  const state = useWorkspace(refreshPin)
  const { nav } = state
  return (
    <>
      <div hidden={Boolean(book)} className="archive-stack desk-frame">
        <Heading {...nav} />
        <CurrentWriting state={state} reading={reading} point={point} />
        {!['discoveries', 'integrations', 'conversation'].includes(nav.view) && (
          <Sections {...nav} />
        )}
        <Feedback {...operation} />
        <div id="desk-content" className="archive-stack">
          <Content state={state} reading={reading} point={point} />
        </div>
      </div>
      {reader}
    </>
  )
}
export function WritingDesk() {
  const owner = useOwnerSession()
  if (!owner) return null
  const source = new URLSearchParams(window.location.search).get('read') === 'source'
  return <Desk>{source ? <SourceReader /> : <Workspace />}</Desk>
}
