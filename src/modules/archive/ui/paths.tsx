'use client'
import { useState, type ReactNode } from 'react'
import type { CollectionSlug } from 'payload'
import { Button } from '@/components/arc/button/button'
import { recordUrl } from './requests'
import { Records, useCopy } from './desk'
import { CreateButton } from './create-button'
import type { Inquiry, Project } from '@/payload-types'

function Link({ to, id, children }: { to: CollectionSlug; id: number; children: ReactNode }) {
  return (
    <a href={recordUrl(to, id)} target="_blank" rel="noreferrer">
      <bdi>{children}</bdi> ↗
    </a>
  )
}
const shared = ['entries', 'sources', 'seeds', 'status']
const populate = {
  entries: { title: true },
  sources: { title: true },
  'creative-seeds': { workingQuestion: true },
  inquiries: { question: true },
}
type SelectedRecord = {
  id: number
  title?: string
  question?: string
  workingQuestion?: string | null
}
function selectionLabel(item: SelectedRecord) {
  return item.title ?? item.question ?? item.workingQuestion ?? '#' + item.id
}
function Selected({
  items,
  to,
  label,
}: {
  items?: (number | SelectedRecord)[] | null
  to: CollectionSlug
  label: string
}) {
  if (!items?.length) return null
  return (
    <div className="desk-step">
      <small>{label}</small>
      {items.map((value) => {
        const item = typeof value === 'number' ? { id: value } : value
        return (
          <Link key={item.id} id={item.id} to={to}>
            {selectionLabel(item)}
          </Link>
        )
      })}
    </div>
  )
}
function Path({ item }: { item: Inquiry | Project }) {
  const { t, term } = useCopy()
  const inquiry = 'question' in item
  const heading = inquiry
    ? { title: item.question, text: item.context, form: null, collection: 'inquiries' as const }
    : { title: item.title, text: item.intent, form: item.form, collection: 'projects' as const }
  return (
    <article className="desk-flow">
      <div className="desk-step">
        <small>
          {term(item.status)} {heading.form}
        </small>
        <h3 className="desk-editorial" dir="auto">
          {heading.title}
        </h3>
        <p dir="auto">{heading.text}</p>
      </div>
      {!inquiry && (
        <Selected items={item.inquiries} to="inquiries" label={t('Questions', 'أسئلة')} />
      )}
      <Selected items={item.entries} to="entries" label={t('Writing', 'نصوص')} />
      <Selected items={item.sources} to="sources" label={t('Works', 'أعمال')} />
      {inquiry && (
        <>
          <Selected items={item.encounters} to="encounters" label={t('Encounters', 'لقاءات')} />
          <Selected items={item.claims} to="claims" label={t('Claims', 'أفكار')} />
          <Selected items={item.mentions} to="mentions" label={t('Evidence', 'شواهد')} />
          <Selected items={item.connections} to="connections" label={t('Connections', 'روابط')} />
        </>
      )}
      <Selected items={item.seeds} to="creative-seeds" label={t('Seeds', 'بذور')} />
      <div className="desk-step">
        <Link to={heading.collection} id={item.id}>
          {t('Continue in editor', 'كمّل في المحرر')}
        </Link>
      </div>
    </article>
  )
}
export function Paths({ section }: { section: 'inquiries' | 'projects' }) {
  const { t } = useCopy()
  const inquiry = section === 'inquiries'
  return (
    <section className="archive-stack">
      <div className="desk-bar">
        <h2>{inquiry ? t('Inquiries', 'الأسئلة') : t('Projects', 'المشروعات')}</h2>
        <CreateButton collection={section}>
          {inquiry ? t('Start inquiry', 'ابدأ سؤالًا') : t('Start project', 'ابدأ مشروعًا')}
        </CreateButton>
      </div>
      <small>
        {t(
          'Selected material opens in a new tab. Use Save there to keep changes.',
          'المواد المختارة بتفتح في تبويب جديد. اضغط حفظ هناك لتثبيت التغييرات.',
        )}
      </small>
      {inquiry ? (
        <Records
          collection="inquiries"
          fields={[
            ...shared,
            'question',
            'context',
            'claims',
            'mentions',
            'connections',
            'encounters',
          ]}
          populate={populate}
        >
          {(item) => <Path item={item} />}
        </Records>
      ) : (
        <Records
          collection="projects"
          fields={[...shared, 'title', 'intent', 'form', 'inquiries']}
          populate={populate}
        >
          {(item) => <Path item={item} />}
        </Records>
      )}
    </section>
  )
}
export function Review() {
  const { t, term } = useCopy()
  const [hidden, toggle] = useState(false)
  return (
    <section className="archive-stack desk-review">
      <div className="desk-bar">
        <h2>{t('Review proposals', 'راجع المقترحات')}</h2>
        <Button variant="ghost" size="sm" aria-pressed={hidden} onClick={() => toggle(!hidden)}>
          {t('Dismissed', 'المستبعد')}
        </Button>
      </div>
      <small>
        {t(
          'Open a record in a new tab to check the evidence and save your decision. You can restore dismissed records.',
          'راجع الشواهد في تبويب جديد. احفظ السجل هناك لتأكيد قرارك. تقدر تستعيد المستبعد.',
        )}
      </small>
      {!hidden && <OwnerReview />}

      <div key={String(hidden)} className="archive-columns">
        <section>
          <h3>{t('Connections', 'روابط')}</h3>
          <Records
            collection="connections"
            fields={['type']}
            where={{ status: { equals: hidden ? 'dismissed' : 'proposed' } }}
            limit={3}
          >
            {(item) => (
              <Link to="connections" id={item.id}>
                {term(item.type)} · {t('Compare evidence', 'قارن الشواهد')} #{item.id}
              </Link>
            )}
          </Records>
        </section>
        <section>
          <h3>{t('Creative seeds', 'بذور إبداعية')}</h3>
          <Records
            collection="creative-seeds"
            fields={['workingQuestion']}
            where={{ status: { equals: hidden ? 'dismissed' : 'ready' } }}
            limit={3}
          >
            {(item) => (
              <Link to="creative-seeds" id={item.id}>
                {item.workingQuestion}
              </Link>
            )}
          </Records>
        </section>
      </div>
    </section>
  )
}

function OwnerReview() {
  const { t } = useCopy()
  return (
    <div className="archive-columns">
      <section>
        <h3>{t('Entries to review', 'نصوص للمراجعة')}</h3>
        <Records
          collection="entries"
          fields={['title']}
          where={{ needsReview: { equals: true } }}
          limit={3}
        >
          {(item) => (
            <Link to="entries" id={item.id}>
              {item.title}
            </Link>
          )}
        </Records>
      </section>
      <section>
        <h3>{t('Proposed life events', 'أحداث مقترحة')}</h3>
        <Records
          collection="life-events"
          fields={['title']}
          where={{ status: { equals: 'proposed' } }}
          limit={3}
        >
          {(item) => (
            <Link to="life-events" id={item.id}>
              {item.title}
            </Link>
          )}
        </Records>
      </section>
    </div>
  )
}
