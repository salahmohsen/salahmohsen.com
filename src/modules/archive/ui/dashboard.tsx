'use client'
import { recordUrl } from './requests'
import { useState } from 'react'
import { CaptureForm, type Target } from './capture'
import { Desk, Records, useCopy, useOwnerSession } from './desk'
import { Library } from './library'
import { Trakt } from './trakt'

function ContinueWork() {
  const { t } = useCopy()
  return (
    <div className="archive-columns">
      <section>
        <h2>{t('Open inquiries', 'أسئلة مفتوحة')}</h2>
        <Records
          collection="inquiries"
          fields={['question', 'context']}
          where={{ status: { equals: 'open' } }}
          limit={3}
        >
          {(item) => (
            <>
              <a href={recordUrl('inquiries', item.id)}>
                <bdi>{item.question}</bdi>
              </a>
              <small dir="auto">{item.context}</small>
            </>
          )}
        </Records>
        <a href={recordUrl('inquiries', 'create')}>{t('Start inquiry', 'ابدأ سؤالًا')}</a>
      </section>
      <section>
        <h2>{t('Current projects', 'مشروعات حالية')}</h2>
        <Records
          collection="projects"
          fields={['title', 'form', 'intent']}
          where={{ status: { in: ['active', 'planned'] } }}
          limit={3}
        >
          {(item) => (
            <>
              <a href={recordUrl('projects', item.id)}>
                <bdi>{item.title}</bdi>
              </a>
              <small dir="auto">{[item.form, item.intent].filter(Boolean).join(' · ')}</small>
            </>
          )}
        </Records>
        <a href={recordUrl('projects', 'create')}>{t('Start project', 'ابدأ مشروعًا')}</a>
      </section>
    </div>
  )
}

function Review() {
  const { t } = useCopy()
  return (
    <details className="archive-line">
      <summary>{t('Review proposals', 'راجع المقترحات')}</summary>
      <div className="archive-columns">
        <section>
          <h3>{t('Proposed connections', 'روابط مقترحة')}</h3>
          <Records
            collection="connections"
            fields={['type', 'rationale', 'qualification']}
            where={{ status: { equals: 'proposed' } }}
            limit={3}
          >
            {(item) => (
              <a href={recordUrl('connections', item.id)}>
                <bdi>
                  {item.type} · {item.rationale ?? item.qualification ?? item.id}
                </bdi>
              </a>
            )}
          </Records>
        </section>
        <section>
          <h3>{t('Seeds ready to consider', 'بذور جاهزة للنظر')}</h3>
          <Records
            collection="creative-seeds"
            fields={['workingQuestion']}
            where={{ status: { equals: 'ready' } }}
            limit={3}
          >
            {(item) => (
              <a href={recordUrl('creative-seeds', item.id)}>
                <bdi>{item.workingQuestion}</bdi>
              </a>
            )}
          </Records>
        </section>
      </div>
      <small>
        {t(
          'Dismissal keeps the record. Reopen it and change Status to restore it.',
          'الاستبعاد يحتفظ بالسجل. افتحه وغيّر الحالة لاستعادته.',
        )}
      </small>
      <div className="archive-row">
        {(['connections', 'creative-seeds'] as const).map((slug) => (
          <a key={slug} href={'/admin/collections/' + slug + '?where[status][equals]=dismissed'}>
            {slug === 'connections'
              ? t('Dismissed connections', 'روابط مستبعدة')
              : t('Dismissed seeds', 'بذور مستبعدة')}
          </a>
        ))}
      </div>
    </details>
  )
}

export function ArchiveDashboard() {
  const owner = useOwnerSession()
  const { t } = useCopy()
  const [target, set] = useState<Target | null>(null)
  const [revision, bump] = useState(0)
  const refresh = () => bump((previous) => previous + 1)
  if (!owner) return null
  const choose = (next: Target | null) => {
    set(next)
    if (next) document.querySelector<HTMLTextAreaElement>('#archive-capture textarea')?.focus()
  }
  return (
    <Desk>
      <h1>{t('Archive', 'الأرشيف')}</h1>
      <div className="archive-workspace">
        <CaptureForm choose={choose} target={target} refresh={refresh} />
        <Library choose={choose} revision={revision} />
      </div>
      <Trakt refresh={refresh} />
      <ContinueWork />
      <Review />
    </Desk>
  )
}
