'use client'
import { edition, recordUrl } from './requests'
import { useState } from 'react'
import { Button } from '@/components/arc/button/button'
import type { Encounter, Source } from '@/payload-types'
import type { Choose } from './capture'
import { Records, useCopy } from './desk'

const rating = (item: Encounter, n: ReturnType<typeof useCopy>['n']) =>
  item.rating != null ? n(item.rating) + '/' + n(item.origin === 'goodreads' ? 5 : 10) : null

const details = (item: Encounter, { term, n }: ReturnType<typeof useCopy>) =>
  [
    term(item.activity),
    item.seasonNumber != null ? 'S' + n(item.seasonNumber) : null,
    item.episodeNumber ? 'E' + n(item.episodeNumber) : null,
    item.episodeTitle,
    rating(item, n),
    item.ratingScope && term(item.ratingScope),
    term(item.origin),
  ]
    .filter(Boolean)
    .join(' · ')

function EventRow({ item, choose }: { item: Encounter; choose: Choose }) {
  const copy = useCopy()
  const { t, day } = copy
  const source = item.source
  const title = typeof source === 'number' ? '#' + source : source.title
  const when = day(item.occurredAt, item.datePrecision)
  const label = [title, when, details(item, copy)].join(' · ')
  return (
    <>
      <a target="_blank" rel="noreferrer" href={recordUrl('encounters', item.id)}>
        <bdi>{label}</bdi>
      </a>
      <div className="archive-row">
        {typeof source !== 'number' && (
          <a target="_blank" rel="noreferrer" href={recordUrl('sources', source.id)}>
            {t('Work', 'العمل')}
          </a>
        )}
        <Button
          type="button"
          variant="ghost"
          onClick={() => choose({ action: 'reflect', title: label, encounter: item.id })}
        >
          {t('Reflect', 'اكتب تأملًا')}
        </Button>
      </div>
    </>
  )
}

export function Encounters({ source, choose }: { source?: number; choose: Choose }) {
  return (
    <Records
      collection="encounters"
      sort="-occurredAt,-id"
      where={source ? { source: { equals: source } } : undefined}
      fields={[
        'source',
        'activity',
        'occurredAt',
        'datePrecision',
        'rating',
        'ratingScope',
        'origin',
        'seasonNumber',
        'episodeNumber',
        'episodeTitle',
      ]}
      populate={{ sources: { title: true } }}
    >
      {(item) => <EventRow item={item} choose={choose} />}
    </Records>
  )
}

export type Local = Pick<
  Source,
  'id' | 'title' | 'creator' | 'edition' | 'identifiers' | 'provenance' | 'type'
>

export function WorkRow({ work, choose }: { work: Local; choose: Choose }) {
  const { t } = useCopy()
  const [history, show] = useState(false)
  const screen = ['film', 'series'].includes(work.type)
  const title = [work.title, edition(work)].filter(Boolean).join(' · ')
  return (
    <div>
      <a target="_blank" rel="noreferrer" href={recordUrl('sources', work.id)}>
        <bdi>{title}</bdi>
      </a>
      <div className="archive-row">
        {work.provenance?.map(
          (item) =>
            item.url?.startsWith('https://') && (
              <a key={item.id} href={item.url} target="_blank" rel="noreferrer">
                {item.provider}
              </a>
            ),
        )}
      </div>
      <div className="archive-row">
        {!screen && (
          <Button
            type="button"
            variant="secondary"
            onClick={() => choose({ action: 'log', source: work.id, title })}
          >
            {t('Log', 'سجّل')}
          </Button>
        )}
        <Button
          type="button"
          variant="ghost"
          onClick={() => choose({ action: 'about', source: work.id, title })}
        >
          {t('Write about', 'اكتب عن العمل')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          aria-expanded={history}
          onClick={() => show(!history)}
        >
          {t('History', 'السجل')}
        </Button>
      </div>
      {screen && (
        <small>{t('Watches and ratings come from Trakt.', 'المشاهدات والتقييمات من Trakt.')}</small>
      )}
      {history && <Encounters source={work.id} choose={choose} />}
    </div>
  )
}
