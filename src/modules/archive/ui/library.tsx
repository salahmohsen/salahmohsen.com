'use client'
import { recordUrl } from './requests'
import { useState } from 'react'
import { Input } from '@/components/arc/input/input'
import SegmentedControl from '@/components/arc/segmented-control/segmented-control'
import type { Choose } from './capture'
import { Records, useCopy } from './desk'
import { Catalog } from './catalog'
import { Encounters, WorkRow } from './work'

function writingRange(date: string) {
  if (!date) return undefined
  const start = new Date(date)
  return {
    greater_than_equal: start.toISOString(),
    less_than: new Date(start.getTime() + 86400000).toISOString(),
  }
}

function Writing({ diary }: { diary: boolean }) {
  const { day, t, term } = useCopy()
  const [date, setDate] = useState('')
  const range = writingRange(date)
  return (
    <section className="archive-stack">
      <Input
        type="date"
        label={t('Find writing by date', 'ابحث عن نص بتاريخ')}
        value={date}
        onChange={(event) => setDate(event.target.value)}
      />
      <Records
        key={date}
        collection="entries"
        sort="-occurredAt,-id"
        fields={['title', 'kind', 'occurredAt', 'writtenAt', 'datePrecision']}
        where={{
          ...(diary ? { kind: { equals: 'diary' } } : {}),
          ...(range ? { or: [{ occurredAt: range }, { writtenAt: range }] } : {}),
        }}
      >
        {(item) => (
          <>
            <a href={recordUrl('entries', item.id)}>
              <bdi>{item.title}</bdi>
            </a>
            <small>
              {day(item.occurredAt ?? item.writtenAt, item.datePrecision)} · {term(item.kind)}
            </small>
          </>
        )}
      </Records>
    </section>
  )
}

export function Library({ choose, revision }: { choose: Choose; revision: number }) {
  const { t } = useCopy()
  const [view, set] = useState('diary')
  return (
    <section className="archive-stack">
      <SegmentedControl
        label={t('Browse', 'تصفح')}
        value={view}
        onValueChange={set}
        touchTargets
        options={[
          { value: 'diary', label: t('Diary only', 'اليوميات') },
          { value: 'library', label: t('Library', 'المكتبة') },
          { value: 'all', label: t('All activity', 'كل النشاط') },
        ]}
      />
      {view === 'library' && <Catalog choose={choose} />}
      <div key={view + revision}>
        {view === 'library' ? (
          <>
            <a href={recordUrl('sources', 'create')}>{t('Add work manually', 'أضف عملًا يدويًا')}</a>
            <Records
              collection="sources"
              fields={['title', 'creator', 'edition', 'type', 'identifiers', 'provenance']}
            >
              {(item) => <WorkRow work={item} choose={choose} />}
            </Records>
          </>
        ) : (
          <div className="archive-columns">
            <div>
              <h2>{t('Writing', 'النصوص')}</h2>
              <Writing diary={view === 'diary'} />
            </div>
            {view === 'all' && (
              <div>
                <h2>{t('Encounters', 'اللقاءات')}</h2>
                <Encounters choose={choose} />
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
