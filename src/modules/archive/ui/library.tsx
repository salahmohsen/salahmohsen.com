'use client'
import { useOptimistic, useState, useRef } from 'react'
import { Button } from '@/components/arc/button/button'
import { Input } from '@/components/arc/input/input'
import { SearchField } from '@/components/arc/search-field/search-field'
import { ArrowDownWideNarrow, ArrowUpNarrowWide, CalendarDays } from 'lucide-react'
import { FilterToolbar, type FilterChip } from '@/components/arc/filter-toolbar/filter-toolbar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/arc/popover/popover'
import { entryKinds } from '../model/archive-options'
import { browsePath, type Shelf, type Filter } from '../model/browse'
import { Feedback, Records, Pagination, useCopy, useOperation } from './desk'
import { Catalog } from './catalog'
import { WorkRow, Encounters } from './work'
import { Trakt } from './trakt'
import { recordUrl, post } from './requests'
import type { Choose } from './capture'
import { WritingRows, type Reading } from './writing'
import './browse.css'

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
type BrowseView = { filter: Filter; shelf?: Shelf }

export const useBrowse = () => {
  const last = useRef(0)
  const [result, set] = useState<BrowseView>({ filter: {} })
  const [view, show] = useOptimistic(result)
  const operation = useOperation()
  const load = (next: BrowseView) => {
    const request = ++last.current
    operation.run(async () => {
      show(next)
      const { filter } = next
      let shelf
      try {
        shelf = await post<Shelf>(browsePath, filter)
      } finally {
        if (last.current === request) set({ filter, shelf })
      }
    })
  }
  const search = (filter: Filter) => load({ filter })
  const refresh = () => load(view)
  return { ...view, search, refresh, operation }
}
type Browse = ReturnType<typeof useBrowse>
type BrowseProps = { browse: Browse; reading: Reading }
type FiltersProps = { browse: Browse; diaryOnly: boolean }

function useFields({ browse: { shelf }, diaryOnly }: FiltersProps) {
  const { t, n, term, day } = useCopy()
  const { kinds = {}, years = {} }: Partial<Shelf> = shelf ?? {}
  const fields = []
  if (!diaryOnly) {
    const options = entryKinds.map((value) => ({
      value,
      label: term(value),
      hint: n(kinds[value] ?? 0),
    }))
    fields.push({ id: 'kind', label: t('Kind', 'النوع'), options })
  }
  const options = Object.entries(years)
    .reverse()
    .map(([value, count]) => ({ value, label: day(value, 'year'), hint: n(count) }))
  if (options.length) fields.push({ id: 'date', label: t('Year', 'السنة'), options })
  return fields
}

function dateChip(date: string, { t, day }: ReturnType<typeof useCopy>) {
  if (date.length === 4) return { id: 'date', label: t('Year', 'السنة'), value: day(date, 'year') }
  return { id: 'date', label: t('Date', 'التاريخ'), value: day(date) }
}

function searchPreview(query: string) {
  const letters = Array.from(query)
  return letters.length > 18 ? letters.slice(0, 18).join('') + '…' : query
}

function useChips({ kind, date, query }: Filter) {
  const copy = useCopy()
  const chips: FilterChip[] = []
  if (kind) chips.push({ id: 'kind', label: copy.t('Kind', 'النوع'), value: copy.term(kind) })
  if (date) chips.push(dateChip(date, copy))
  if (query)
    chips.push({ id: 'query', label: copy.t('Search', 'البحث'), value: searchPreview(query) })
  return chips
}

function FilterBar({ browse, diaryOnly, clear }: FiltersProps & { clear: () => void }) {
  const { t, ar } = useCopy()
  const { filter, search } = browse
  const fields = useFields({ browse, diaryOnly })
  const chips = useChips({ ...filter, kind: diaryOnly ? undefined : filter.kind })
  const apply = (id: string, value?: string) => {
    if (id === 'query') clear()
    search({ ...filter, [id]: value, page: 1 })
  }
  return (
    <div className="desk-facets">
      <FilterToolbar
        filters={chips}
        label={t('Filter writing', 'تصفية النصوص')}
        addFilter={
          fields.length
            ? {
                fields,
                align: ar ? 'start' : 'end',
                label: t('Add filter', 'أضف فلتر'),
                onAdd: (chip) => {
                  const field = fields.find(({ id }) => id === chip.id)
                  const option = field?.options.find(({ label }) => label === chip.value)
                  if (option) apply(chip.id, option.value)
                },
              }
            : undefined
        }
        onRemove={(id) => apply(id)}
        onClearAll={() => {
          clear()
          search(diaryOnly ? { kind: 'diary' } : {})
        }}
        text={{
          empty: t('No filters applied', 'من غير فلاتر'),
          clearAll: t('Clear all', 'امسح الكل'),
          back: t('Back to filters', 'ارجع للفلاتر'),
          remove: (chip) => t(`Remove ${chip}`, `احذف ${chip}`),
          added: (chip) => t(`Added ${chip}`, `أضفت ${chip}`),
          removed: (chip) => t(`Removed ${chip}`, `حذفت ${chip}`),
          changed: (label, value) =>
            t(`${label} changed to ${value}`, `${label} اتغيّر إلى ${value}`),
          cleared: t('All filters cleared', 'اتمسحت كل الفلاتر'),
        }}
      />
    </div>
  )
}

function ExactDate({ filter, search }: Browse) {
  const { t } = useCopy()
  const [open, show] = useState(false)
  const label = t('Find writing by date', 'ابحث عن نص بتاريخ')
  return (
    <Popover open={open} onOpenChange={show}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="ghost" aria-label={label}>
          <CalendarDays size={16} aria-hidden />
          {t('Date', 'التاريخ')}
        </Button>
      </PopoverTrigger>
      <PopoverContent dir={t('ltr', 'rtl')} lang={t('en', 'ar')} aria-label={label}>
        <form
          className="archive-stack"
          action={(data) => {
            search({ ...filter, page: 1, date: String(data.get('date')) })
            show(false)
          }}
        >
          <Input
            type="date"
            name="date"
            label={label}
            required
            defaultValue={filter.date?.length === 10 ? filter.date : ''}
          />
          <Button type="submit" size="sm">
            {t('Apply date', 'طبّق التاريخ')}
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}

function ResultCount({ shelf, operation }: Browse) {
  const { t, n } = useCopy()
  if (operation.pending) return t('Searching…', 'بندور…')
  if (!shelf) return null
  return `${n(shelf.total)} ${t(shelf.total === 1 ? 'result' : 'results', 'نتيجة')}`
}

function BrowseActions({ browse }: { browse: Browse }) {
  const { t } = useCopy()
  const { filter, search } = browse
  const Order = filter.oldest ? ArrowUpNarrowWide : ArrowDownWideNarrow
  return (
    <div className="desk-filter-end">
      <small role="status">{!browse.operation.failed && <ResultCount {...browse} />}</small>
      <ExactDate {...browse} />
      <Button
        size="sm"
        variant="ghost"
        onClick={() => search({ ...filter, page: 1, oldest: !filter.oldest })}
      >
        <Order size={16} aria-hidden />
        {filter.oldest ? t('Oldest first', 'الأقدم أولًا') : t('Newest first', 'الأحدث أولًا')}
      </Button>
    </div>
  )
}

function BrowseResults({ browse, reading }: BrowseProps) {
  const { t } = useCopy()
  const { shelf, filter, search } = browse
  if (!shelf) return null
  return (
    <>
      {shelf.total ? (
        <WritingRows items={shelf.items} reading={reading} />
      ) : (
        <p>{t('Try another search or clear the filters.', 'جرّب بحث تاني أو امسح الفلاتر.')}</p>
      )}
      <Pagination
        page={shelf.page}
        totalPages={shelf.pages}
        onPage={(page) => search({ ...filter, page })}
      />
    </>
  )
}

export function BrowseWriting({
  browse,
  reading,
  diaryOnly = false,
}: BrowseProps & { diaryOnly?: boolean }) {
  const { t, ar } = useCopy()
  const { filter, search, operation } = browse
  const [words, change] = useState('')
  return (
    <section className="archive-stack desk-browse">
      <div className="desk-search-head">
        <div>
          <h2>{t('Browse archive', 'تصفّح الأرشيف')}</h2>
          <small>
            {t(
              'Searches titles and text here. Correspondence titles only.',
              'البحث هنا في العنوان والنص. المراسلات بالعنوان بس.',
            )}
          </small>
        </div>
        <form
          className="desk-search"
          action={() => search({ ...filter, page: 1, query: words.trim() })}
        >
          <SearchField
            value={words}
            onValueChange={(value) => {
              change(value)
              if (!value && filter.query) search({ ...filter, page: 1, query: '' })
            }}
            autoComplete="off"
            dir={words ? 'auto' : ar ? 'rtl' : 'ltr'}
            maxLength={240}
            labelHidden
            label={t('Private search', 'بحث خاص')}
            clearLabel={t('Clear search', 'امسح البحث')}
            placeholder={t('Search writing', 'ابحث في النصوص')}
          />
          <Button type="submit" size="sm" disabled={operation.pending}>
            {t('Search', 'ابحث')}
          </Button>
        </form>
      </div>
      <fieldset disabled={operation.pending} className="desk-filters">
        <FilterBar browse={browse} diaryOnly={diaryOnly} clear={() => change('')} />
        <BrowseActions browse={browse} />
      </fieldset>
      {operation.failed ? (
        <Feedback {...operation} />
      ) : (
        <BrowseResults browse={browse} reading={reading} />
      )}
    </section>
  )
}
