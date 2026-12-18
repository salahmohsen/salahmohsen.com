'use client'
import type { ArchiveProfile, Mention, Entry } from '@/payload-types'
import { recordUrl } from './requests'
import { relationId } from '../model/entry-links'
import { useCopy } from './desk'
type Chapters = ArchiveProfile['chapters']
const stale = (entry: Entry, item: Mention) => {
  const fingerprint = item.engine?.inputFingerprint
  return fingerprint && fingerprint !== entry.processing?.contentFingerprint
}
const currentText = (entry: Entry | null, item: Mention) =>
  !entry || entry.deletedAt || stale(entry, item) ? '' : entry.bodyText
const effectiveDate = (item: Mention, entry: Entry) =>
  item.occurredAt ?? entry.occurredAt ?? entry.writtenAt

function chaptersAt(chapters: Chapters, date?: string | null) {
  const when = date?.slice(0, 10)
  return when
    ? (chapters ?? [])
        .filter(
          (ch) =>
            ch.startDate.slice(0, 10) <= when && (!ch.endDate || ch.endDate.slice(0, 10) >= when),
        )
        .map((ch) => ch.label)
    : []
}

const populated = <T,>(value: T | number) => (typeof value === 'number' ? null : value)
const speakerNames = (item: Mention) =>
  [item.speakerLabel, populated(item.person)?.name, populated(item.source)?.title].filter(Boolean)

function Attribution({
  item,
  chapters,
  entry,
}: {
  item: Mention
  chapters: Chapters
  entry: Entry
}) {
  const { day, t, term } = useCopy()
  const date = effectiveDate(item, entry)
  const precision = entry.datePrecision
  const speaker = speakerNames(item)
  const periods = precision === 'exact' ? chaptersAt(chapters, date) : []
  return (
    <small dir="auto">
      {[
        term(item.voiceType),
        ...speaker,
        item.stance ? term(item.stance) : t('Stance unknown', 'الموقف غير محدد'),
        day(date, precision),
        precision && term(precision),
        ...periods,
      ]
        .filter(Boolean)
        .join(' · ')}
    </small>
  )
}

function Excerpt({ position, text, quote }: { position: number; text: string; quote: string }) {
  const { t } = useCopy()
  return position < 0 ? (
    <p>
      {t(
        'Exact passage unavailable. Check the original before relying on this evidence.',
        'المقطع غير متاح حرفيًا. راجع الأصل قبل اعتماد الدليل.',
      )}
    </p>
  ) : (
    <blockquote dir="auto">
      {text.slice(Math.max(0, position - 180), position)}
      <mark>{quote}</mark>
      {text.slice(position + quote.length, position + quote.length + 180)}
    </blockquote>
  )
}

const claimLabel = (claim: Mention['claim']) =>
  typeof claim === 'number' ? '#' + claim : claim.statement
function PassageLinks({ entry, item }: { entry: Entry | null; item: Mention }) {
  const { t } = useCopy()
  return (
    <div className="archive-row">
      <a href={recordUrl('mentions', item.id)}>{t('Evidence', 'الدليل')}</a>
      {entry && !entry.deletedAt && (
        <a href={recordUrl('entries', entry.id)}>
          <bdi>{entry.title}</bdi>
        </a>
      )}
    </div>
  )
}
export function Passage({ item, chapters }: { item: Mention; chapters: Chapters }) {
  const entry = populated(item.entry)
  const claim = item.claim
  const quote = item.verbatimExcerpt
  const text = currentText(entry, item) ?? ''
  const position = text.indexOf(quote)
  return (
    <div className="archive-stack">
      <a href={recordUrl('claims', Number(relationId(claim)))}>
        <bdi>{claimLabel(claim)}</bdi>
      </a>
      <Excerpt position={position} text={text} quote={quote} />
      {position >= 0 && entry && <Attribution item={item} chapters={chapters} entry={entry} />}
      <PassageLinks entry={entry} item={item} />
    </div>
  )
}
