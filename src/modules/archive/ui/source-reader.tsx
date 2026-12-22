'use client'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Button } from '@/components/arc/button/button'
import { conversationPath, type CitedOriginal, type PassageRange } from '../model/conversation'
import { useCopy } from './desk'
import { post } from './requests'
import { useConversationSession } from './use-conversation'
import './conversation.css'

const graphemes = typeof Intl.Segmenter === 'function' ? new Intl.Segmenter() : undefined

function passageText(body: string, { start, end }: PassageRange) {
  if (!graphemes) return null
  const points = Array.from(body)
  const before = points.slice(0, start).join('')
  const passage = points.slice(start, end).join('')
  const segments = graphemes.segment(body)
  const boundary = (offset: number) =>
    offset === body.length || segments.containing(offset)?.index === offset
  if (!boundary(before.length) || !boundary(before.length + passage.length)) return null
  return { before, passage, after: points.slice(end).join('') }
}

function Original({ original }: { original: CitedOriginal }) {
  const { t, n } = useCopy()
  const [index, select] = useState(0)
  const mark = useRef<HTMLElement>(null)
  const { title, body, ranges } = original
  const range = ranges[index]!
  const text = passageText(body, range)
  useLayoutEffect(() => {
    mark.current?.scrollIntoView({ block: 'center' })
  }, [index])
  return (
    <article className="archive-stack conversation-original">
      <h1 className="desk-editorial" dir="auto">
        {title}
      </h1>
      <div className="desk-bar">
        <span role="status">
          {t(
            `Passage ${n(index + 1)} of ${n(ranges.length)}`,
            `المقطع ${n(index + 1)} من ${n(ranges.length)}`,
          )}
        </span>
        {ranges.length > 1 && (
          <div className="archive-row">
            <Button
              variant="secondary"
              size="sm"
              disabled={index === 0}
              onClick={() => select(index - 1)}
            >
              {t('Previous', 'السابق')}
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={index === ranges.length - 1}
              onClick={() => select(index + 1)}
            >
              {t('Next', 'التالي')}
            </Button>
          </div>
        )}
      </div>
      {!text && (
        <small>
          {t(
            'Showing the original without a highlight to keep the characters intact.',
            'عشان الحروف تفضل سليمة، ده النص الأصلي من غير تحديد.',
          )}{' '}
          <bdi dir="ltr">
            [{range.start}, {range.end})
          </bdi>
        </small>
      )}
      <div className="desk-body" dir="auto">
        {text ? (
          <>
            {text.before}
            <mark ref={mark}>{text.passage}</mark>
            {text.after}
          </>
        ) : (
          body
        )}
      </div>
    </article>
  )
}

function subscribe(change: () => void) {
  window.addEventListener('hashchange', change)
  document.addEventListener('visibilitychange', change)
  return () => {
    window.removeEventListener('hashchange', change)
    document.removeEventListener('visibilitychange', change)
  }
}

const locator = () =>
  document.hidden ? null : (window.location.hash.match(/^#source=([a-f0-9-]{36})$/u)?.[1] ?? '')

export function SourceReader() {
  const session = useConversationSession()
  const key = useSyncExternalStore(subscribe, locator)
  if (key === null || session === null) return null
  return <Source key={String(session) + key} locator={key} />
}

function Source({ locator }: { locator: string }) {
  const { t } = useCopy()
  const [result, show] = useState<(CitedOriginal & { expires: number }) | null>()
  useEffect(() => {
    const controller = new AbortController()
    const start = Date.now()
    const expire = () => {
      if (!controller.signal.aborted) show(null)
    }
    void post<CitedOriginal>(
      conversationPath,
      { action: 'source', key: locator },
      controller.signal,
    ).then((original) => {
      if (controller.signal.aborted) return
      const expires = start + original.remaining
      show(expires > Date.now() ? { ...original, expires } : null)
    }, expire)
    return () => controller.abort()
  }, [locator])
  useEffect(() => {
    if (!result) return
    const timer = window.setTimeout(() => show(null), result.expires - Date.now())
    return () => window.clearTimeout(timer)
  }, [result])
  if (result === undefined)
    return <p role="status">{t('Checking access…', 'بنتأكد من إذن القراءة…')}</p>
  if (!result)
    return (
      <p role="alert">
        {t(
          'This link has expired or the source is unavailable. Ask again to get a fresh link.',
          'الرابط انتهى أو النص مش متاح. اسأل تاني عشان تاخد رابط جديد.',
        )}
      </p>
    )
  return <Original original={result} />
}
