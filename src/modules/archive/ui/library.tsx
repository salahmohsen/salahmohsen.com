'use client'
import { useState, useId } from 'react'
import { Button } from '@/components/arc/button/button'
import { Input } from '@/components/arc/input/input'
import { SearchField } from '@/components/arc/search-field/search-field'
import { Select } from '@/components/arc/select/select'
import { entryKinds } from '../model/archive-options'
import { browsePath, type Shelf, type Filter } from '../model/browse'
import { Feedback, Records, Pagination, useCopy, useOperation } from './desk'
import { Catalog } from './catalog'
import { WorkRow, Encounters } from './work'
import { Trakt } from './trakt'
import { recordUrl, post } from './requests'
import type { Choose } from './capture'
import { WritingRows, type Reading } from './writing'

export function Library({ choose }: { choose: Choose }) {
  const { t } = useCopy()
  return (
    <div className="desk-reader">
      <section className="archive-stack">
        <h2>{t('Library', 'المكتبة')}</h2>
        <Records
          collection="sources"
          fields={['title', 'creator', 'edition', 'type', 'identifiers', 'provenance']}
        >
          {(item) => <WorkRow work={item} choose={choose} />}
        </Records>
      </section>
      <aside className="archive-stack">
        <h2>{t('Find a work', 'ابحث عن عمل')}</h2>
        <Catalog choose={choose} />
        <a target="_blank" rel="noreferrer" href={recordUrl('sources', 'create')}>
          {t('Add work manually', 'أضف عملًا يدويًا')}
        </a>
      </aside>
    </div>
  )
}
export function Activity({ choose, refresh }: { choose: Choose; refresh: () => void }) {
  const { t } = useCopy()
  return (
    <div className="archive-stack">
      <h2>{t('Encounters', 'اللقاءات')}</h2>
      <Encounters choose={choose} />
      <Trakt refresh={refresh} />
    </div>
  )
}
export const useBrowse = () => {
  const [shelf, set] = useState<Shelf>()
  const [filter, update] = useState<Filter>({})
  const operation = useOperation()
  const search = (next: Filter) => {
    update(next)
    operation.run(async () => set(await post<Shelf>(browsePath, next)))
  }
  return { filter, shelf, search, operation }
}
type Browse = ReturnType<typeof useBrowse>
function Types({ browse }: { browse: Browse }) {
  const { ar, t, term, n } = useCopy()
  const { shelf, filter, search } = browse
  const dir = ar ? 'rtl' : 'ltr'
  return (
    <>
      <Select
        label={t('Kind', 'النوع')}
        dir={dir}
        value={filter.kind ?? 'all'}
        options={[
          { label: t('All writing', 'كل النصوص'), value: 'all' },
          ...entryKinds.map((value) => ({ value, label: term(value) })),
        ]}
        onValueChange={(value) =>
          search({ ...filter, kind: entryKinds.find((k) => k === value), page: 1 })
        }
      />
      <Select
        label={t('Year', 'السنة')}
        dir={dir}
        value={filter.date?.slice(0, 4) ?? 'all'}
        options={[
          { label: t('All years', 'كل السنين'), value: 'all' },
          ...(shelf?.years ?? []).map((value) => ({
            value,
            label: n(Number(value)).replace(/[,٬]/g, ''),
          })),
        ]}
        onValueChange={(value) =>
          search({ ...filter, date: value === 'all' ? undefined : value, page: 1 })
        }
      />
    </>
  )
}
export function BrowseWriting({ browse, reading }: { browse: Browse; reading: Reading }) {
  const { t, n } = useCopy()
  const { shelf, filter, search, operation } = browse
  const [words, change] = useState('')
  const form = useId()
  const reset = () => {
    change('')
    search({})
  }
  return (
    <section className="archive-stack">
      <h2>{t('Browse archive', 'تصفّح الأرشيف')}</h2>
      <form
        id={form}
        className="desk-search"
        action={() => {
          search({ ...filter, page: 1, query: words })
        }}
      >
        <SearchField
          value={words}
          onValueChange={change}
          autoComplete="off"
          dir="auto"
          maxLength={240}
          label={t('Private search', 'بحث خاص')}
          clearLabel={t('Clear search', 'امسح البحث')}
          placeholder={t('Search writing', 'ابحث في النصوص')}
        />
        <Button type="submit" size="sm" disabled={operation.pending}>
          {t('Search', 'ابحث')}
        </Button>
      </form>
      <small>
        {t(
          'Searches titles and text here. Correspondence titles only.',
          'البحث هنا في العنوان والنص. المراسلات بالعنوان بس.',
        )}
      </small>
      <fieldset disabled={operation.pending} className="desk-filters">
        <Types browse={browse} />
        <Input
          type="date"
          label={t('Find writing by date', 'ابحث عن نص بتاريخ')}
          value={filter.date?.length === 10 ? filter.date : ''}
          onChange={(event) =>
            search({ ...filter, page: 1, date: event.target.value || undefined })
          }
        />
        <Button
          size="sm"
          variant="ghost"
          onClick={() => search({ ...filter, page: 1, oldest: !filter.oldest })}
        >
          {filter.oldest ? t('Oldest first', 'الأقدم أولًا') : t('Newest first', 'الأحدث أولًا')}
        </Button>
        <Button size="sm" variant="ghost" onClick={reset}>
          {t('Clear filters', 'امسح الفلاتر')}
        </Button>
      </fieldset>
      <Feedback {...operation} />
      {shelf && !operation.pending && !operation.failed && (
        <>
          <small role="status">
            {n(shelf.total)} {t('results', 'نتيجة')}
          </small>
          <WritingRows items={shelf.items} reading={reading} />
          <Pagination
            page={shelf.page}
            totalPages={shelf.pages}
            onPage={(page) => search({ ...filter, page })}
          />
        </>
      )}
    </section>
  )
}
