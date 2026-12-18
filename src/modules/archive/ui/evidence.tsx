'use client'
import { recordUrl } from './requests'
import { useDocumentInfo, useField, usePayloadAPI } from '@payloadcms/ui'
import { useState } from 'react'
import type { Where } from 'payload'
import { Button } from '@/components/arc/button/button'
import type { ArchiveProfile, Connection, CreativeSeed, Mention } from '@/payload-types'
import { relationId } from '../model/entry-links'
import { Desk, Feedback, Records, useCopy, useOwnerSession } from './desk'

type Chapters = ArchiveProfile['chapters']
type EvidenceProps = { chapters: Chapters; where: Where }

function chaptersAt(chapters: Chapters, date?: string | null) {
  const when = date?.slice(0, 10)
  return when
    ? chapters
        ?.filter(
          (ch) =>
            ch.startDate.slice(0, 10) <= when && (!ch.endDate || ch.endDate.slice(0, 10) >= when),
        )
        .map((ch) => ch.label)
    : []
}

const speakerNames = (item: Mention) =>
  [
    item.speakerLabel,
    typeof item.person === 'object' ? item.person?.name : null,
    typeof item.source === 'object' ? item.source?.title : null,
  ].filter(Boolean)

function Attribution({ item, chapters }: { item: Mention; chapters: Chapters }) {
  const { day, t, term } = useCopy()
  const entry = typeof item.entry === 'number' ? null : item.entry
  const date = item.occurredAt ?? entry?.occurredAt ?? entry?.writtenAt
  const precision = entry?.datePrecision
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
        ...(periods ?? []),
      ]
        .filter(Boolean)
        .join(' · ')}
    </small>
  )
}

function Passage({ item, chapters }: { item: Mention; chapters: Chapters }) {
  const { t } = useCopy()
  const entry = typeof item.entry === 'number' ? null : item.entry
  const claim = item.claim
  const quote = item.verbatimExcerpt
  const text = entry?.deletedAt ? '' : (entry?.bodyText ?? '')
  const position = text.indexOf(quote)
  return (
    <div className="archive-stack">
      <a href={recordUrl('claims', Number(relationId(claim)))}>
        <bdi>{typeof claim === 'number' ? '#' + claim : claim.statement}</bdi>
      </a>
      {position < 0 ? (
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
      )}
      <Attribution item={item} chapters={chapters} />
      <div className="archive-row">
        <a href={recordUrl('mentions', item.id)}>{t('Evidence', 'الدليل')}</a>
        {entry && !entry.deletedAt && (
          <a href={recordUrl('entries', entry.id)}>
            <bdi>{entry.title}</bdi>
          </a>
        )}
      </div>
    </div>
  )
}

function Evidence({ chapters, where }: EvidenceProps) {
  return (
    <Records
      collection="mentions"
      where={where}
      sort="-occurredAt,-id"
      fields={[
        'claim',
        'entry',
        'verbatimExcerpt',
        'voiceType',
        'speakerLabel',
        'stance',
        'person',
        'source',
        'occurredAt',
      ]}
      populate={{
        entries: {
          title: true,
          bodyText: true,
          occurredAt: true,
          writtenAt: true,
          datePrecision: true,
          deletedAt: true,
        },
        claims: { statement: true },
        people: { name: true },
        sources: { title: true },
      }}
    >
      {(item) => <Passage item={item} chapters={chapters} />}
    </Records>
  )
}

function Side({ claim, chapters }: { claim: Connection['sourceClaim']; chapters: Chapters }) {
  const { t } = useCopy()
  const id = Number(relationId(claim))
  return (
    <section>
      <a href={recordUrl('claims', id)}>
        {t('Claim', 'فكرة')} #{id}
      </a>
      <Evidence where={{ claim: { equals: id } }} chapters={chapters} />
    </section>
  )
}

function BothSides({ connection, chapters }: { connection: Connection; chapters: Chapters }) {
  const { t, term } = useCopy()
  return (
    <section className="archive-stack">
      <a href={recordUrl('connections', connection.id)}>
        {term(connection.type)} · {term(connection.status ?? 'proposed')}
      </a>
      <p dir="auto">{connection.rationale}</p>
      <small dir="auto">
        {connection.qualification ?? t('No qualification recorded', 'لا توجد تحفظات مسجلة')}
      </small>
      <div className="archive-columns">
        <Side claim={connection.sourceClaim} chapters={chapters} />
        <Side claim={connection.targetClaim} chapters={chapters} />
      </div>
    </section>
  )
}

const byId = (items: unknown[]) => ({ id: { in: items.map(relationId) } })

function LinkedEvidence({
  items,
  title,
  chapters,
}: {
  items: CreativeSeed['supportingMentions']
  title: string
  chapters: Chapters
}) {
  const { t } = useCopy()
  return (
    <section>
      <h3>{title}</h3>
      {items?.length ? (
        <Evidence where={byId(items)} chapters={chapters} />
      ) : (
        <small>{t('None linked', 'لا توجد روابط')}</small>
      )}
    </section>
  )
}

function Grounds({ seed, chapters }: { seed: CreativeSeed; chapters: Chapters }) {
  const { t } = useCopy()
  return (
    <>
      <LinkedEvidence
        title={t('Supporting evidence', 'أدلة مؤيدة')}
        items={seed.supportingMentions}
        chapters={chapters}
      />
      <LinkedEvidence
        title={t('Counterevidence', 'أدلة مضادة')}
        items={seed.counterevidenceMentions}
        chapters={chapters}
      />
      {seed.claims?.length ? (
        <Records collection="claims" fields={['statement']} where={byId(seed.claims)}>
          {(claim) => <Side claim={claim} chapters={chapters} />}
        </Records>
      ) : null}
      {seed.connections?.length ? (
        <Records
          collection="connections"
          where={byId(seed.connections)}
          fields={['sourceClaim', 'targetClaim', 'rationale', 'type', 'qualification', 'status']}
        >
          {(connection) => <BothSides connection={connection} chapters={chapters} />}
        </Records>
      ) : null}
      {seed.riffs?.length ? (
        <Records collection="entries" fields={['title']} where={byId(seed.riffs)}>
          {(item) => (
            <a href={recordUrl('entries', item.id)}>
              <bdi>{item.title}</bdi>
            </a>
          )}
        </Records>
      ) : null}
      {seed.sources?.length ? (
        <Records collection="sources" fields={['title']} where={byId(seed.sources)}>
          {(item) => (
            <a href={recordUrl('sources', item.id)}>
              <bdi>{item.title}</bdi>
            </a>
          )}
        </Records>
      ) : null}
    </>
  )
}

function Decision({ seed }: { seed: boolean }) {
  const { t, term } = useCopy()
  const { value, setValue } = useField<string>({ path: 'status' })
  const [previous, remember] = useState(seed ? 'incubating' : 'proposed')
  const dismissed = value === 'dismissed'
  return (
    <div className="archive-row">
      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          if (!dismissed) remember(value)
          setValue(dismissed ? previous : 'dismissed')
        }}
      >
        {dismissed ? t('Restore', 'استعد') : t('Dismiss', 'استبعد')}
      </Button>
      <small>
        {t(
          'Save to change status. The record and its links remain.',
          'احفظ لتغيير الحالة. يبقى السجل وروابطه.',
        )}{' '}
        · {term(value)}
      </small>
    </div>
  )
}

function ReadContext() {
  const { collectionSlug, id, initialData } = useDocumentInfo()
  const [{ data, isLoading, isError }] = usePayloadAPI('/api/globals/archive-profile', {
    initialParams: { select: { chapters: true } },
  })
  if (isLoading || isError) return <Feedback pending={isLoading} failed={isError} />
  const chapters = (data as ArchiveProfile).chapters
  if (collectionSlug === 'creative-seeds')
    return <Grounds seed={initialData as CreativeSeed} chapters={chapters} />
  if (collectionSlug === 'connections')
    return <BothSides connection={initialData as Connection} chapters={chapters} />
  const key = collectionSlug === 'entries' ? 'entry' : collectionSlug === 'claims' ? 'claim' : 'id'
  return <Evidence chapters={chapters} where={{ [key]: { equals: id } }} />
}

export function ArchiveContext() {
  const owner = useOwnerSession()
  const { collectionSlug, id, isTrashed, lastUpdateTime } = useDocumentInfo()
  const { t } = useCopy()
  const [open, setOpen] = useState(false)
  if (!id || isTrashed || !owner) return null
  const seed = collectionSlug === 'creative-seeds'
  return (
    <Desk>
      <details onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary>
          {t('Claims and evidence in saved context', 'الأفكار والأدلة في سياقها المحفوظ')}
        </summary>
        {open && (
          <div className="archive-stack">
            <ReadContext key={lastUpdateTime} />
            {(seed || collectionSlug === 'connections') && <Decision seed={seed} />}
          </div>
        )}
      </details>
    </Desk>
  )
}
