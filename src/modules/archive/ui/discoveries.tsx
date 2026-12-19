'use client'
import { useEffect, useState } from 'react'
import { Button } from '@/components/arc/button/button'
import { Dialog, DialogContent, DialogTrigger, DialogClose } from '@/components/arc/dialog/dialog'
import { discoveryPath, type Discovery, type DiscoveryInput } from '../model/discovery'
import { Feedback, useCopy, useOperation } from './desk'
import { Comparison } from './discovery-comparison'
import { ChatInvitations } from './chat-invitations'
import { post } from './requests'
import './discoveries.css'

type Decision = Extract<DiscoveryInput, { revision: string }>
type Choice = { item: Discovery; decide: (input: Decision) => void }

function DeleteDiscovery({ item, decide }: Choice) {
  const { t } = useCopy()
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm">
          {t('Delete', 'احذف')}
        </Button>
      </DialogTrigger>
      <DialogContent
        title={t('Permanently delete this discovery?', 'تحذف الاحتمال ده نهائيًا؟')}
        description={t(
          'This permanently removes the discovery and its evidence links and ends active reading invitations. Your entries stay intact. Existing backups expire separately.',
          'الاحتمال وروابطه بالشواهد هيتمسحوا نهائيًا ودعوات القراءة المفتوحة هتنتهي. نصوصك هتفضل زي ما هي. النسخ الاحتياطية ليها مدة حفظ منفصلة.',
        )}
        lang={t('en', 'ar')}
        dir={t('ltr', 'rtl')}
        closeLabel={t('Close', 'إغلاق')}
      >
        <div className="archive-row">
          <DialogClose asChild>
            <Button variant="secondary">{t('Cancel', 'إلغاء')}</Button>
          </DialogClose>
          <DialogClose asChild>
            <Button
              variant="danger"
              onClick={() =>
                decide({
                  action: 'delete',
                  id: item.id,
                  revision: item.revision,
                  confirmDelete: true,
                })
              }
            >
              {t('Delete permanently', 'احذف نهائيًا')}
            </Button>
          </DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Decisions({ item, decide }: Choice) {
  const { t } = useCopy()
  const { id, revision, status } = item
  if (item.stale) return null
  if (status === 'dismissed')
    return (
      <Button size="sm" onClick={() => decide({ id, revision, action: 'restore' })}>
        {t('Restore', 'استرجع')}
      </Button>
    )
  return (
    <>
      {status === 'suggested' && (
        <Button size="sm" onClick={() => decide({ id, revision, action: 'keep' })}>
          {t('Keep', 'احتفظ')}
        </Button>
      )}
      <Button
        variant="secondary"
        size="sm"
        onClick={() => decide({ id, revision, action: 'dismiss' })}
      >
        {t('Dismiss', 'استبعد')}
      </Button>
    </>
  )
}

function DiscoveryRow(props: Choice) {
  const { t, day } = useCopy()
  const { item } = props
  return (
    <details className="archive-line" name="discovery">
      <summary>
        {item.stale ? (
          <>
            {t('Evidence unavailable', 'الشواهد غير متاحة')} <bdi>#{item.id}</bdi>
          </>
        ) : (
          <bdi>{item.title}</bdi>
        )}
        <small> · {day(item.createdAt)}</small>
      </summary>
      {item.stale ? (
        <p>
          {t(
            'The source changed or is unavailable. Only deletion is available.',
            'النص اتغيّر أو مش متاح. تقدر تحذف الاحتمال بس.',
          )}
        </p>
      ) : (
        <Comparison item={item} />
      )}
      <div className="archive-row">
        <Decisions {...props} />
        <DeleteDiscovery {...props} />
      </div>
    </details>
  )
}

async function list() {
  const { items } = await post<{ items: Discovery[] }>(discoveryPath, { action: 'list' })
  return items
}

export function KeptReadings({ entryId, kind }: { entryId: number; kind: string }) {
  if (kind === 'correspondence' || kind === 'dream') return null
  return <Context entryId={entryId} />
}
function Context({ entryId }: { entryId: number }) {
  const { t } = useCopy()
  const [items, set] = useState<Discovery[]>()
  const operation = useOperation()
  const toggle = () => {
    if (items) return set(undefined)
    operation.run(async () => {
      const result = await post<{ items: Discovery[] }>(discoveryPath, {
        action: 'context',
        entryId,
      })
      set(result.items)
    })
  }
  return (
    <section className="discovery archive-stack">
      <div>
        <Button
          size="sm"
          variant="secondary"
          disabled={operation.pending}
          aria-expanded={Boolean(items)}
          onClick={toggle}
        >
          {items
            ? t('Hide kept readings', 'اخفِ القراءات المحفوظة')
            : t('Show kept readings', 'اعرض القراءات المحفوظة')}
        </Button>
      </div>
      <Feedback {...operation} />
      {items?.length === 0 && (
        <p>{t('No current kept readings for this entry.', 'مفيش قراءات محفوظة سارية للنص ده.')}</p>
      )}
      {items?.map((item) => (
        <details className="archive-line" key={item.revision}>
          <summary>
            <bdi>{item.title}</bdi>
          </summary>
          <Comparison item={item} />
        </details>
      ))}
    </section>
  )
}

function useDiscoveries() {
  const [items, set] = useState<Discovery[] | null>()
  const [last, notify] = useState<Decision['action']>()
  const operation = useOperation()
  useEffect(() => {
    let current = true
    void list()
      .then((rows) => {
        if (current) set(rows)
      })
      .catch(() => {
        if (current) set(null)
      })
    return () => {
      current = false
    }
  }, [])
  function decide(input: Decision) {
    operation.run(async () => {
      notify(undefined)
      set(undefined)
      await post(discoveryPath, input)
      notify(input.action)
      set(await list())
    })
  }
  function reload() {
    operation.run(async () => set(await list()))
  }
  return { items, operation, decide, last, reload, failed: items === null || operation.failed }
}

function LoadStatus({
  message,
  initial,
  failed,
  pending,
  reload,
}: {
  message?: string
  initial: boolean
  failed: boolean
  pending: boolean
  reload: () => void
}) {
  const { t } = useCopy()
  if (failed)
    return (
      <div role="alert" className="archive-row">
        {t(
          'Could not verify the latest records. Reload before making another change.',
          'تعذّر التأكد من آخر تحديث. أعد التحميل قبل أي تعديل تاني.',
        )}
        <Button size="sm" variant="secondary" disabled={pending} onClick={reload}>
          {t('Reload', 'أعد التحميل')}
        </Button>
      </div>
    )
  return <p role="status">{initial || pending ? t('Working…', 'جارٍ التنفيذ…') : message}</p>
}

export function Discoveries() {
  const { t, n } = useCopy()
  const { items, operation, decide, last, reload, failed } = useDiscoveries()
  const [view, choose] = useState<Discovery['status']>('suggested')
  const sections = [
    ['suggested', t('Suggested', 'مقترحة')],
    ['kept', t('Kept', 'محفوظة')],
    ['dismissed', t('Dismissed', 'مستبعدة')],
  ] as const
  const messages = {
    keep: t('Kept for context.', 'اتحفظ للسياق.'),
    dismiss: t(
      'Dismissed. You can restore it from Dismissed.',
      'تم الاستبعاد. تقدر تسترجعه من المستبعدة.',
    ),
    restore: t('Restored to Suggested.', 'رجع للمقترحة.'),
    delete: t('Discovery deleted.', 'اتحذف الاحتمال.'),
  }
  const visible = items?.filter((item) => item.status === view)
  return (
    <section className="discovery archive-stack">
      <div className="pub-article-bar">
        <nav className="pub-article-tabs" aria-label={t('Discoveries', 'احتمالات')}>
          {sections.map(([id, label]) => (
            <button type="button" key={id} aria-pressed={view === id} onClick={() => choose(id)}>
              {label} {items && n(items.filter((item) => item.status === id).length)}
            </button>
          ))}
        </nav>
      </div>
      <div className="archive-stack discovery-intro">
        <h2>{t('Discoveries', 'احتمالات')}</h2>
        <p>
          {t(
            'These readings are tentative. Keep one for context or dismiss it to hide it until restored. Neither changes your writing.',
            'دي قراءات محتملة. احتفظ بالاحتمال للسياق أو استبعده عشان يختفي لحد ما تسترجعه. نصوصك بتفضل زي ما هي.',
          )}
        </p>
        <ChatInvitations />
        <LoadStatus
          message={last && messages[last]}
          initial={items === undefined}
          failed={failed}
          pending={operation.pending}
          reload={reload}
        />
      </div>
      <fieldset disabled={operation.pending}>
        {visible?.map((item) => (
          <DiscoveryRow key={item.revision} item={item} decide={decide} />
        ))}
        {visible?.length === 0 && <p>{t('Nothing here yet', 'لا توجد سجلات بعد')}</p>}
      </fieldset>
    </section>
  )
}
