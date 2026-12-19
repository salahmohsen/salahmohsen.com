'use client'
import { ArrowRight, ChevronRight } from 'lucide-react'
import type { Writing } from '../model/browse'
import { useCopy } from './desk'
import './reveal.css'
import './writing.css'

export type Reading = { read: (item: Writing) => void; cover?: { id: number; url: string } }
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
export function previewFor(item: Writing, cover: Reading['cover']) {
  return cover?.id === item.id ? cover.url : undefined
}
function WritingRow({ item, reading }: { item: Writing; reading: Reading }) {
  const { t, term, day } = useCopy()
  const url = previewFor(item, reading.cover)
  const mail = item.kind === 'correspondence'
  return (
    <button
      type="button"
      className="pub-reveal-row"
      data-cover={url ? true : undefined}
      onClick={() => reading.read(item)}
    >
      {url && (
        <span className="pub-reveal-cover" aria-hidden>
          <img alt="" src={url} loading="lazy" />
        </span>
      )}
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
export function Lead({ item, reading, label }: { item: Writing; reading: Reading; label: string }) {
  const { day, t } = useCopy()
  return (
    <section className="desk-lead">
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
