'use client'
import type { Discovery } from '../model/discovery'
import { useCopy } from './desk'
import { recordUrl } from './requests'

type Evidence = Discovery['evidence'][number]

function Passage({ evidence }: { evidence: Evidence }) {
  const { context, contextStart, start, end, excerpt } = evidence
  const letters = Array.from(context)
  const from = start - contextStart
  const to = end - contextStart
  if (from < 0 || letters.slice(from, to).join('') !== excerpt) return null
  return (
    <blockquote dir="auto">
      {letters.slice(0, from).join('')}
      <mark>{excerpt}</mark>
      {letters.slice(to).join('')}
    </blockquote>
  )
}

function Ground({ evidence }: { evidence: Evidence }) {
  const { t, day, term } = useCopy()
  const { role, speaker, stance, title, entryId, writtenAt, occurredAt, datePrecision } = evidence
  return (
    <section className="archive-stack">
      <div>
        <small>
          {role === 'counter' ? t('Counterevidence', 'شاهد مضاد') : t('Evidence', 'شاهد')}
        </small>
        <h3>
          <a href={recordUrl('entries', entryId)} target="_blank" rel="noreferrer">
            <bdi>{title}</bdi> ↗
          </a>
        </h3>
        <small>
          {term(speaker)} · {term(stance)}
        </small>
      </div>
      <Passage evidence={evidence} />
      <small>
        {occurredAt && (
          <>
            {t('Occurred', 'حصل')} {day(occurredAt, datePrecision)} ·{' '}
          </>
        )}
        {t('Written', 'اتكتب')} {day(writtenAt)}
      </small>
    </section>
  )
}

export function Comparison({ item }: { item: Discovery }) {
  const { t, day } = useCopy()
  const details = [
    [t('Why this pairing?', 'إيه اللي يربطهم؟'), item.whyNow],
    [t('Another reading', 'قراءة تانية'), item.alternative],
    [t('Objection', 'اعتراض'), item.objection],
    [t('What’s missing', 'إيه اللي ناقص؟'), item.gap],
    [t('What could change this reading?', 'إيه اللي ممكن يغيّر القراءة دي؟'), item.overturn],
    [t('Open question', 'سؤال مفتوح'), item.question],
  ]
  return (
    <div className="comparison">
      <div>
        <small>
          {t('Tentative', 'احتمال')} ·{' '}
          {item.chronology === 'change'
            ? t('Possible change over time', 'تغيّر محتمل مع الوقت')
            : t('Contrast', 'تباين')}
        </small>
        <p dir="auto">{item.reading}</p>
      </div>
      <div className="discovery-pair">
        {item.evidence.map((evidence) => (
          <Ground
            key={`${evidence.entryId}-${evidence.start}-${evidence.end}`}
            evidence={evidence}
          />
        ))}
      </div>
      <div className="discovery-pair">
        {details.map(([label, text]) => (
          <section key={label}>
            <h3>{label}</h3>
            <p dir="auto">{text}</p>
          </section>
        ))}
      </div>
      <small>
        {t('Suggested by', 'اقتراح من')} <bdi>{item.model}</bdi> · {day(item.createdAt)}
      </small>
    </div>
  )
}
