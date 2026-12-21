'use client'
import { Passage } from './passage'
import { EntryProcessing } from './entry-processing'
import { recordUrl } from './requests'
import {
  useDocumentInfo,
  useField,
  useFormModified,
  useFormProcessing,
  usePayloadAPI,
} from '@payloadcms/ui'
import { useState } from 'react'
import type { Where } from 'payload'
import { Button } from '@/components/arc/button/button'
import type { ArchiveProfile, Connection, CreativeSeed } from '@/payload-types'
import { relationId } from '../model/entry-links'
import { Desk, Feedback, Records, useCopy, useOwnerSession } from './desk'

type Chapters = ArchiveProfile['chapters']
type EvidenceProps = { chapters: Chapters; where: Where }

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
        'engine',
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
          processing: true,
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

const linked = <T,>(items: T[] | null | undefined): items is T[] => Boolean(items?.length)
function RelatedWorks({ seed }: { seed: CreativeSeed }) {
  return (
    <>
      {' '}
      {linked(seed.riffs) ? (
        <Records collection="entries" fields={['title']} where={byId(seed.riffs)}>
          {(item) => (
            <a href={recordUrl('entries', item.id)}>
              <bdi>{item.title}</bdi>
            </a>
          )}
        </Records>
      ) : null}
      {linked(seed.sources) ? (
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
      {linked(seed.claims) ? (
        <Records collection="claims" fields={['statement']} where={byId(seed.claims)}>
          {(claim) => <Side claim={claim} chapters={chapters} />}
        </Records>
      ) : null}
      {linked(seed.connections) ? (
        <Records
          collection="connections"
          where={byId(seed.connections)}
          fields={['sourceClaim', 'targetClaim', 'rationale', 'type', 'qualification', 'status']}
        >
          {(connection) => <BothSides connection={connection} chapters={chapters} />}
        </Records>
      ) : null}
      <RelatedWorks seed={seed} />
    </>
  )
}

function DecisionState() {
  const modified = useFormModified()
  const processing = useFormProcessing()
  const { t } = useCopy()
  if (processing) return t('Saving…', 'جارٍ الحفظ…')
  return modified
    ? t('Pending · Save applies all record changes', 'تغييرات معلّقة · الحفظ بيطبّق كل تعديلات السجل')
    : t('Saved status', 'الحالة المحفوظة')
}
function defaultStatus(seed: boolean) {
  return seed ? 'incubating' : 'proposed'
}
function Decision({ seed }: { seed: boolean }) {
  const { t, term } = useCopy()
  const { value, setValue } = useField<string>({ path: 'status' })
  const [previous, remember] = useState(() => defaultStatus(seed))
  const dismissed = value === 'dismissed'
  return (
    <div className="archive-row">
      {!seed && value === 'proposed' && (
        <Button type="button" size="sm" onClick={() => setValue('confirmed')}>
          {t('Confirm link', 'أكّد الرابط')}
        </Button>
      )}
      <Button
        size="sm"
        type="button"
        variant="secondary"
        onClick={() => {
          if (!dismissed) remember(value)
          setValue(dismissed ? previous : 'dismissed')
        }}
      >
        {dismissed ? t('Restore', 'استعد') : t('Dismiss', 'استبعد')}
      </Button>
      <small role="status">
        <DecisionState /> · {term(value)} ·{' '}
        {t('Dismissal keeps all links.', 'الاستبعاد بيحتفظ بكل الروابط.')}
      </small>
    </div>
  )
}

function ReadContext() {
  const [{ data, isLoading, isError }] = usePayloadAPI('/api/globals/archive-profile', {
    initialParams: { select: { chapters: true } },
  })
  if (isLoading || isError) return <Feedback pending={isLoading} failed={isError} />
  return <DocumentGrounds chapters={(data as ArchiveProfile).chapters} />
}
const evidenceKey = (slug?: string) =>
  slug === 'entries' ? 'entry' : slug === 'claims' ? 'claim' : 'id'
function DocumentGrounds({ chapters }: { chapters: Chapters }) {
  const { collectionSlug, id, initialData } = useDocumentInfo()
  if (collectionSlug === 'creative-seeds')
    return <Grounds seed={initialData as CreativeSeed} chapters={chapters} />
  if (collectionSlug === 'connections')
    return <BothSides connection={initialData as Connection} chapters={chapters} />
  const key = evidenceKey(collectionSlug)
  return <Evidence chapters={chapters} where={{ [key]: { equals: id } }} />
}

export function ArchiveContext() {
  const owner = useOwnerSession()
  const { id, isTrashed } = useDocumentInfo()
  if (!id || isTrashed || !owner) return null
  return <ContextPanel />
}
function ContextPanel() {
  const { collectionSlug, lastUpdateTime } = useDocumentInfo()
  const { t } = useCopy()
  const [open, setOpen] = useState(false)
  const seed = collectionSlug === 'creative-seeds'
  return (
    <Desk>
      {collectionSlug === 'entries' && <EntryProcessing />}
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
