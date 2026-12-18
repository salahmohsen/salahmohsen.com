import { recordUrl } from './requests'
import type { ProviderReport } from '../model/provider-request'
import { useCopy } from './desk'

type Findings = Pick<ProviderReport, 'review' | 'missing'>

export function Holds({ review, missing }: Findings) {
  const { t, n } = useCopy()
  if (!review.length && !missing.length) return null
  return (
    <details>
      <summary>
        {t('Check uncertain matches', 'راجع المطابقات المشكوك فيها')} (
        {n(review.length + missing.length)})
      </summary>
      <p>
        {t(
          'Check identifiers on the linked records, then preview again. Missing records stay in the archive.',
          'راجع المعرّفات في السجلات المرتبطة ثم عاين مجددًا. تبقى السجلات المفقودة في الأرشيف.',
        )}
      </p>
      {review.map((row) => (
        <div key={JSON.stringify(row)} className="archive-line">
          <bdi>
            {row.reason} · {row.key}{' '}
            {Object.entries(row.identifiers)
              .map(([name, id]) => name + ' ' + id)
              .join(' · ')}
          </bdi>
          <div className="archive-row">
            {row.candidates.map(
              (id) =>
                id > 0 && (
                  <a key={id} href={recordUrl(row.key ? 'encounters' : 'sources', id)}>
                    {row.key ? t('Encounter', 'لقاء') : t('Work', 'عمل')} {n(id)}
                  </a>
                ),
            )}
          </div>
        </div>
      ))}
      {missing.map((id) => (
        <div key={id}>
          <a href={recordUrl('encounters', id)}>
            {t('Missing encounter', 'لقاء مفقود')} {n(id)}
          </a>
        </div>
      ))}
    </details>
  )
}

export function Report({ report, sync = false }: { report: ProviderReport; sync?: boolean }) {
  const { t, n } = useCopy()
  const summary = (counts: ProviderReport['sources']) =>
    [
      n(counts.created) + ' ' + t('new', 'جديد'),
      n(counts.updated) + ' ' + t('updated', 'محدّث'),
      n(counts.unchanged) + ' ' + t('unchanged', 'دون تغيير'),
    ].join(' · ')
  return (
    <div role="status">
      <p>
        {t('Works', 'أعمال')} · {summary(report.sources)}
      </p>
      {sync ? (
        <p>
          {t('Encounters', 'لقاءات')} · {summary(report.encounters)}
        </p>
      ) : (
        report.sourceIds.map((id) => (
          <a key={id} href={recordUrl('sources', id)}>
            {t('Open work', 'افتح العمل')} {n(id)}
          </a>
        ))
      )}
      <Holds {...report} />
    </div>
  )
}
