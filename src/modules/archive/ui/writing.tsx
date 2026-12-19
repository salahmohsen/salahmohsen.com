'use client'
import { ArrowRight, ChevronRight } from 'lucide-react'
import { chosenCover, type Preview, type Writing } from '../model/browse'
import { useCopy } from './desk'
import './reveal.css'
import './writing.css'

export type Reading = { read: (item: Writing) => void; cover?: Preview }
export function EmptyWriting({ hasLead }: { hasLead: boolean }) {
  const { t } = useCopy()
  return (
    <p>
      {hasLead
        ? t('Your latest entry is above.', 'آخر نص ليك فوق.')
        : t(
            'Save your first entry in Quick capture to see it here.',
            'احفظ أول نص من الكتابة السريعة عشان يظهر هنا.',
          )}
    </p>
  )
}
export function WritingRows({ items, reading }: { items: Writing[]; reading: Reading }) {
  return (
    <div className="pub-reveal-rows">
      {items.map((item) => (
        <WritingRow key={item.id} item={item} reading={reading} />
      ))}
    </div>
  )
}
function firstPhoto(photos: string[] = [], chosen?: string) {
  return chosen && photos.includes(chosen) ? chosen : photos[0]
}
function previewFor(item: Writing, cover: Reading['cover'], pinned = false) {
  if (item.kind === 'correspondence') return
  const chosen = chosenCover(cover, item)
  return pinned || item.kind === 'diary' ? firstPhoto(item.photos, chosen) : chosen
}
const hasCover = (url?: string) => (url ? true : undefined)

function Cover({ url, pinned = false }: { url: string; pinned?: boolean }) {
  return (
    <span className="pub-reveal-cover" aria-hidden>
      <img alt="" src={url} decoding="async" loading={pinned ? 'eager' : 'lazy'} />
    </span>
  )
}
function WritingRow({ item, reading }: { item: Writing; reading: Reading }) {
  const { t, term, day } = useCopy()
  const url = previewFor(item, reading.cover)
  const mail = item.kind === 'correspondence'
  return (
    <button
      type="button"
      className="pub-reveal-row"
      data-cover={hasCover(url)}
      onClick={() => reading.read(item)}
    >
      {url && <Cover url={url} />}
      <time className="pub-reveal-meta">{day(item.date, item.precision)}</time>
      <span className="pub-reveal-main">
        <strong className="pub-reveal-link">
          <bdi>{item.title}</bdi>
        </strong>
        <span className="pub-reveal-excerpt" dir="auto">
          {item.excerpt}
        </span>
        <span className="pub-reveal-cta" aria-hidden>
          {t('Read entry', 'اقرأ النص')} <ArrowRight size={15} />
        </span>
      </span>
      <span className="pub-reveal-meta">
        {mail ? t('Preview correspondence', 'عاين المراسلات') : term(item.kind)}
      </span>
      <span className="pub-reveal-chevron">
        <ChevronRight size={16} />
      </span>
    </button>
  )
}
export function Lead({
  item,
  reading,
  pinned,
}: {
  item: Writing
  reading: Reading
  pinned: boolean
}) {
  const { day, t } = useCopy()
  const label = pinned
    ? t('Pinned in this tab', 'مثبّت في التبويب ده')
    : t('Latest writing', 'أحدث نص')
  const url = previewFor(item, reading.cover, pinned)
  return (
    <section className="desk-lead" data-pinned={pinned || undefined} data-cover={hasCover(url)}>
      {url && <Cover key={url} url={url} pinned={pinned} />}
      <small>
        {day(item.date, item.precision)} · {label}
      </small>
      <h2 className="desk-editorial">
        <bdi>{item.title}</bdi>
      </h2>
      <p>
        <bdi>{item.excerpt}</bdi>
      </p>
      <button type="button" className="desk-jump" onClick={() => reading.read(item)}>
        {t('Continue reading', 'كمّل القراءة')} <ArrowRight size={16} />
      </button>
    </section>
  )
}
