'use client'
import { provider, edition } from './requests'
import { useState, useId } from 'react'
import { Button } from '@/components/arc/button/button'
import { Input } from '@/components/arc/input/input'
import { ToggleStrip } from '@/components/sdk/toggle-strip'
import type { ProviderReport, ProviderRequest } from '../model/provider-request'
import type { Choose } from './capture'
import { Feedback, useCopy, useOperation } from './desk'
import { Report } from './report'
import { WorkRow, type Local } from './work'

type Query = Extract<ProviderRequest, { action: 'local' }>
type Match = Omit<Local, 'id' | 'provenance' | 'identifiers'> & {
  url: string
  identifiers: NonNullable<Local['identifiers']>
}
type Target = 'new' | number | undefined

type MatchResult = { report: ProviderReport; target: Target; applied: boolean }

function MatchActions({
  local,
  select,
  result,
}: {
  local: Local[]
  select: (target: Target, apply?: boolean) => void
  result?: MatchResult
}) {
  const { t, n } = useCopy()
  return (
    <>
      <div className="archive-row">
        <Button type="button" variant="secondary" onClick={() => select(undefined)}>
          {t('Preview match', 'عاين المطابقة')}
        </Button>
        <Button type="button" variant="ghost" onClick={() => select('new')}>
          {t('Preview separate edition', 'عاين نسخة مستقلة')}
        </Button>
      </div>
      {local.length > 0 && (
        <details>
          <summary>{t('Attach to a verified work', 'اربط بعمل مؤكد')}</summary>
          {local.map((work) => (
            <div key={work.id}>
              <bdi>
                {work.title} · {edition(work)}
              </bdi>{' '}
              <Button type="button" variant="ghost" onClick={() => select(work.id)}>
                {t('Preview', 'عاين')} #{n(work.id)}
              </Button>
            </div>
          ))}
        </details>
      )}
      {result && (
        <>
          <Report report={result.report} />
          {!result.report.review.length && (
            <Button
              type="button"
              onClick={() => select(result.target ?? result.report.sourceIds[0] ?? 'new', true)}
            >
              {t('Save metadata only', 'احفظ البيانات فقط')}
            </Button>
          )}
        </>
      )}
    </>
  )
}

type SelectionProps = { item: Match; type: Query['type']; local: Local[]; choose: Choose }
function Selection({ item, type, local, choose }: SelectionProps) {
  const operation = useOperation()
  const [result, set] = useState<MatchResult>()
  const select = (target: Target, apply = false) =>
    operation.run(async () => {
      set(undefined)
      const { googleBooksId, tmdbMovieId, tmdbShowId } = item.identifiers
      const id = googleBooksId ?? tmdbMovieId ?? tmdbShowId
      const report = await provider<ProviderReport>({
        action: 'select',
        type,
        id: id!,
        target,
        apply,
      })
      set({ report, target, applied: apply && report.review.length === 0 })
    })
  const saved = result?.applied && result.report.sourceIds[0]
  return (
    <fieldset className="archive-line" disabled={operation.pending}>
      <a href={item.url} target="_blank" rel="noreferrer">
        <bdi>{item.title}</bdi>
      </a>
      <small>
        <bdi>{edition(item)}</bdi>
      </small>
      {saved ? (
        <WorkRow work={{ ...item, id: saved, type }} choose={choose} />
      ) : (
        <MatchActions local={local} select={select} result={result} />
      )}
      <Feedback {...operation} />
    </fieldset>
  )
}

type SearchProps = { books: boolean; image: string; pending: boolean; search: () => void }

function ProviderSearch({ books, image, pending, search }: SearchProps) {
  const { t } = useCopy()
  const [logo, setLogo] = useState<'loading' | 'failed' | 'ready'>('loading')
  const brand = books
    ? { label: 'Search Books', alt: 'Powered by Google', width: undefined, credits: null }
    : {
        label: t('Search TMDB', 'ابحث في TMDB'),
        alt: 'TMDB',
        width: 96,
        credits: (
          <div>
            <h3>{t('Credits', 'المصدر')}</h3>
            <p>This product uses the TMDB API but is not endorsed or certified by TMDB.</p>
          </div>
        ),
      }
  return (
    <>
      <div className="archive-row">
        <Button
          type="button"
          variant="secondary"
          disabled={pending || logo !== 'ready'}
          onClick={search}
        >
          {brand.label}
        </Button>
        <img
          onLoad={() => setLogo('ready')}
          onError={() => setLogo('failed')}
          src={image}
          width={brand.width}
          alt={brand.alt}
          referrerPolicy="no-referrer"
        />
      </div>
      {logo === 'failed' && (
        <p role="alert">
          {t(
            'Provider logo unavailable. Reopen the provider before searching.',
            'شعار الخدمة غير متاح. أعد فتحها قبل البحث.',
          )}
        </p>
      )}
      {brand.credits}
    </>
  )
}

type ResultsProps = { query: Query; local: Local[]; choose: Choose }

function External({ query, local, choose, image }: ResultsProps & { image: string }) {
  const { t } = useCopy()
  const operation = useOperation()
  const [items, set] = useState<Match[]>()
  const books = query.type === 'book'
  const search = () =>
    operation.run(async () => {
      set(undefined)
      const { results } = await provider<{ results: Match[] }>({ ...query, action: 'external' })
      set(results)
    })
  return (
    <section className="archive-stack">
      <ProviderSearch books={books} image={image} pending={operation.pending} search={search} />
      <Feedback {...operation} />
      {items && (
        <div>
          <h3>{books ? 'Google Books search results' : 'TMDB'}</h3>
          {!items.length && (
            <p>{t('No matches. Try another title.', 'لا نتائج. جرّب عنوانًا آخر.')}</p>
          )}
          {items.map((item) => (
            <Selection key={item.url} item={item} type={query.type} local={local} choose={choose} />
          ))}
        </div>
      )}
    </section>
  )
}

function Results({ query, local, choose }: ResultsProps) {
  const { t } = useCopy()
  const [external, show] = useState<string>()
  const operation = useOperation()
  const open = () =>
    operation.run(async () => {
      const { image } = await provider<{ image: string }>({ action: 'branding', type: query.type })
      show(image)
    })
  const name = query.type === 'book' ? 'Google Books' : 'TMDB'
  return (
    <>
      <section>
        <h3>{t('Local results', 'نتائج محلية')}</h3>
        {!local.length && <p>{t('No local matches', 'لا توجد مطابقات محلية')}</p>}
        {local.map((work) => (
          <div className="archive-line" key={work.id}>
            <WorkRow work={work} choose={choose} />
          </div>
        ))}
      </section>
      <small>
        {t(
          'Opening loads the provider logo. Only Search sends these words to',
          'الفتح يحمّل شعار الخدمة. البحث فقط يرسل هذه الكلمات إلى',
        )}{' '}
        {name} · <bdi>{query.query}</bdi>
      </small>
      <Feedback {...operation} />
      {external ? (
        <External image={external} query={query} local={local} choose={choose} />
      ) : (
        <div>
          <Button type="button" variant="secondary" disabled={operation.pending} onClick={open}>
            {t('Open', 'افتح')} {name}
          </Button>
        </div>
      )}
    </>
  )
}

export function Catalog({ choose }: { choose: Choose }) {
  const { t } = useCopy()
  const operation = useOperation()
  const [words, edit] = useState('')
  const typeLabel = useId()
  const [type, setType] = useState('book')
  const [result, set] = useState<{ query: Query; local: Local[] }>()
  return (
    <section className="archive-stack desk-catalog">
      <div>
        <small id={typeLabel}>{t('Work type', 'نوع العمل')}</small>
        <ToggleStrip
          labelledBy={typeLabel}
          value={type}

          onValueChange={(value) => {
            setType(value)
            set(undefined)
          }}
          items={[
            { value: 'book', content: t('Books', 'كتب') },
            { value: 'film', content: t('Films', 'أفلام') },
            { value: 'series', content: t('Series', 'مسلسلات') },
          ]}
        />
      </div>
      <form
        action={(data) => {
          const query: Query = {
            action: 'local',
            type: type as Query['type'],
            query: String(data.get('query')).trim(),
          }
          set(undefined)
          operation.run(async () => {
            const { results } = await provider<{ results: Local[] }>(query)
            set({ query, local: results })
          })
        }}
      >
        <fieldset className="desk-search" disabled={operation.pending}>
          <Input
            label={t('Title, creator or ISBN', 'العنوان أو المؤلف أو ISBN')}
            name="query"
            required
            maxLength={240}
            dir="auto"
            value={words}
            onChange={(event) => {
              edit(event.target.value)
              set(undefined)
            }}
          />
          <Button variant="secondary" type="submit">
            {t('Search locally', 'ابحث محليًا')}
          </Button>
        </fieldset>
      </form>
      <Feedback {...operation} />
      {result && result.query.type === type && <Results {...result} choose={choose} />}
    </section>
  )
}
