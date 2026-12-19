'use client'
import { KeptReadings } from './discoveries'
import { useState } from 'react'
import { ArrowLeft, BookOpen, Columns2 } from 'lucide-react'
import { Button } from '@/components/arc/button/button'
import {
  readingPath,
  type Original,
  type Comparison,
  type Ground,
  type BookMark,
} from '../model/reading'
import { post, recordUrl } from './requests'
import { Feedback, useOperation, useCopy } from './desk'
import type { Writing } from '../model/browse'

function Passage({ ground }: { ground: Ground }) {
  const { t, day, term } = useCopy()
  const index = ground.context.indexOf(ground.quote)
  return (
    <article className="archive-stack">
      <small>
        {day(ground.date, ground.precision)} · {term(ground.precision)} · {term(ground.voice)}{' '}
        <bdi>{ground.speaker}</bdi> ·{' '}
        {ground.stance ? term(ground.stance) : t('Stance unknown', 'الموقف غير محدد')}
      </small>
      <h3 dir="auto">{ground.title}</h3>
      <blockquote dir="auto">{ground.quote}</blockquote>
      <details>
        <summary>{t('Show context', 'اعرض السياق')}</summary>
        <p dir="auto">
          {ground.context.slice(0, index)}
          <mark>{ground.quote}</mark>
          {ground.context.slice(index + ground.quote.length)}
        </p>
      </details>
      <a href={recordUrl('entries', ground.entry)} target="_blank" rel="noreferrer">
        {t('Open original in new tab', 'افتح الأصل في تبويب جديد')}
      </a>
    </article>
  )
}
function Pair({ pair }: { pair: Comparison }) {
  const { t, term } = useCopy()
  return (
    <section className="archive-stack archive-line">
      <div className="archive-columns">
        <Passage ground={pair.left} />
        <Passage ground={pair.right} />
      </div>
      <section className="desk-reason archive-stack">
        <small>
          {term(pair.status)} · {term(pair.kind)}
        </small>
        <h3>{t('Why these passages are linked', 'ليه المقطعين مرتبطين؟')}</h3>
        <p dir="auto">{pair.rationale ?? t('No explanation recorded', 'لا يوجد تفسير مسجل')}</p>
        <h3>{t('What might challenge this reading', 'إيه اللي ممكن يغيّر القراءة دي؟')}</h3>
        <p dir="auto">
          {pair.qualification ?? t('No qualification recorded', 'لا توجد تحفظات مسجلة')}
        </p>
        <a href={recordUrl('connections', pair.id)} target="_blank" rel="noreferrer">
          {t('All evidence and review in a new tab', 'كل الأدلة والمراجعة في تبويب جديد')}
        </a>
      </section>
    </section>
  )
}
const count = (pairs: Comparison[]) => pairs[0]?.total ?? 0
function Compare({ id }: { id: number }) {
  const { t, n } = useCopy()
  const operation = useOperation()
  const [pairs, set] = useState<Comparison[]>()
  const open = () =>
    operation.run(async () => {
      set(await post<Comparison[]>(readingPath, { entry: id, compare: true }))
    })
  return (
    <section className="archive-stack">
      <Button
        size="sm"
        variant="secondary"
        type="button"
        aria-expanded={Boolean(pairs)}
        disabled={operation.pending}
        onClick={() => (pairs ? set(undefined) : open())}
      >
        <Columns2 size={16} />
        {pairs ? t('Close comparison', 'اقفل المقارنة') : t('Compare passages', 'قارن المقاطع')}
      </Button>
      <Feedback {...operation} />
      {pairs && (
        <div className="archive-stack">
          <small>
            {t('One pair per link. Shown', 'مقطعان لكل رابط. المعروض')} {n(pairs.length)} /{' '}
            {n(count(pairs))}
          </small>
          {pairs.map((pair) => (
            <Pair key={pair.id} pair={pair} />
          ))}
        </div>
      )}
    </section>
  )
}
type Actions = {
  pinned: boolean
  preview?: string
  back: () => void
  hold: (item: Writing) => void
  cover: (url: string) => void
}
function Pictures({
  diary,
  images,
  choose,
  selected,
}: {
  diary: boolean
  selected?: string
  images: Original['images']
  choose: (url: string) => void
}) {
  const { t, n } = useCopy()
  if (!images.length) return null
  return (
    <details>
      <summary>{t('Images in this entry', 'صور في النص')}</summary>
      {images.map((image, i) => (
        <figure key={image.id}>
          <img alt={image.description} src={image.src} loading="lazy" />
          <Button
            size="sm"
            variant="secondary"
            aria-pressed={selected === image.src}
            onClick={() => {
              const next = selected === image.src ? '' : image.src
              choose(next)
            }}
          >
            {selected === image.src
              ? diary
                ? t('Use first image', 'استخدم أول صورة')
                : t('Remove preview', 'شيل المعاينة')
              : t('Use as row preview', 'استخدمها للمعاينة')}{' '}
            · {n(i + 1)}
          </Button>
        </figure>
      ))}
      <small>
        {diary
          ? t(
              'The first photo appears by default. Your choice lasts until you reload this tab.',
              'أول صورة بتظهر تلقائيًا. اختيارك بيفضل لحد ما تحمّل التبويب ده من جديد.',
            )
          : t(
              'One preview in this tab until you reload.',
              'صورة واحدة في التبويب لحد إعادة التحميل.',
            )}
      </small>
    </details>
  )
}
function PinToDesk({ pinned, pin }: { pinned: boolean; pin: () => void }) {
  const { t } = useCopy()
  return (
    <div className="desk-pin">
      <Button size="sm" variant="secondary" disabled={pinned} onClick={pin}>
        <BookOpen size={16} />
        {pinned ? t('Pinned to desk', 'مثبّت على المكتب') : t('Pin to desk', 'ثبّت على المكتب')}
      </Button>
      <small role="status">
        {pinned
          ? t(
              'Open it from Recent writing in this tab. Leaving the desk or reloading clears the pin.',
              'هتلاقيه في أحدث النصوص في التبويب ده. التثبيت بيروح لو سبت المكتب أو حمّلت الصفحة من جديد.',
            )
          : t(
              'Pin one entry above Recent writing in this tab. A new pin, leaving the desk or reloading clears it.',
              'التثبيت فوق أحدث النصوص في التبويب ده بس. بيروح لو ثبّت نص تاني أو سبت المكتب أو حمّلت الصفحة من جديد.',
            )}
      </small>
    </div>
  )
}
export function Reader({ book, actions }: { book: BookMark; actions: Actions }) {
  const { t, day, term } = useCopy()
  const { item, original } = book
  const [size, set] = useState(1)
  return (
    <div className="archive-stack desk-frame desk-reading">
      <div className="desk-bar">
        <Button size="sm" variant="ghost" onClick={actions.back}>
          <ArrowLeft size={16} />
          {t('Back', 'ارجع')}
        </Button>
        <div className="archive-row">
          <Button
            size="sm"
            variant="secondary"
            aria-label={t('Smaller text', 'صغّر الخط')}
            disabled={!size}
            onClick={() => set(size - 1)}
          >
            A−
          </Button>
          <Button
            size="sm"
            variant="secondary"
            aria-label={t('Larger text', 'كبّر الخط')}
            disabled={size === 3}
            onClick={() => set(size + 1)}
          >
            A+
          </Button>
        </div>
      </div>
      <header>
        <small>
          {term(item.kind)} · {day(item.date, item.precision)} · {term(item.precision ?? 'undated')}
        </small>
        <h1 className="desk-editorial" dir="auto">
          {item.title}
        </h1>
      </header>
      <div className="desk-reader">
        <article>
          <div className="desk-body" data-scale={size} dir="auto">
            {original.text}
          </div>
        </article>
        <aside className="archive-stack">
          <a href={recordUrl('entries', item.id)} target="_blank" rel="noreferrer">
            {t('Edit original in a new tab', 'حرّر الأصل في تبويب جديد')}
          </a>
          {item.kind !== 'correspondence' && (
            <>
              <PinToDesk pinned={actions.pinned} pin={() => actions.hold(item)} />
              <Pictures
                diary={item.kind === 'diary'}
                images={original.images}
                choose={actions.cover}
                selected={actions.preview}
              />
            </>
          )}
        </aside>
      </div>
      {original.linked && <Compare id={item.id} />}
      <KeptReadings entryId={item.id} kind={item.kind} />
    </div>
  )
}
