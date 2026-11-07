'use client'

import { AnimatePresence, LayoutGroup, motion, useReducedMotion } from 'motion/react'
import Link from 'next/link'
import { useState } from 'react'
import { Arrow } from './Arrow'

type Copy = {
  title: string
  badge: string
  head: [string, string, string]
  rows: [string, string, string][]
  fieldLabel: string
  fieldValue: string
  note: string
}

const copy: Record<'ltr' | 'rtl', Copy> = {
  ltr: {
    title: 'Client orders',
    badge: 'Live',
    head: ['Client', 'Project', 'Status'],
    rows: [
      ['Nile Studio', 'Booking site', 'In review'],
      ['Orchard Labs', 'Admin dashboard', 'Building'],
      ['Haya Clinic', 'Patient portal', 'Shipped'],
    ],
    fieldLabel: 'Search clients',
    fieldValue: 'Type a name…',
    note: 'One component, laid out left to right.',
  },
  rtl: {
    title: 'طلبات العملاء',
    badge: 'مباشر',
    head: ['العميل', 'المشروع', 'الحالة'],
    rows: [
      ['استوديو النيل', 'موقع حجوزات', 'قيد المراجعة'],
      ['معامل البستان', 'لوحة تحكم', 'قيد التنفيذ'],
      ['عيادة حياة', 'بوابة المرضى', 'تم التسليم'],
    ],
    fieldLabel: 'ابحث عن عميل',
    fieldValue: 'اكتب اسمًا…',
    note: 'نفس المكوّن، من اليمين إلى اليسار.',
  },
}

export function Hero({
  headline,
  introduction,
  action,
  availability,
}: {
  headline: string
  introduction: string
  action: { label: string; href: string }
  availability: string | null
}) {
  const [dir, setDir] = useState<'ltr' | 'rtl'>('ltr')
  const reduce = useReducedMotion()
  const t = copy[dir]
  const spring = reduce
    ? { duration: 0 }
    : { type: 'spring' as const, stiffness: 260, damping: 30, mass: 0.9 }

  return (
    <section className="hero" aria-labelledby="hero-title">
      <div className="wrap hero__grid">
        <div>
          <p className="eyebrow">Frontend engineer · Cairo</p>
          <h1 id="hero-title" className="hero__lockup">
            <span className="line">
              <span>Salah Mohsen</span>
            </span>
            <span className="line" lang="ar" dir="rtl" aria-hidden="true">
              <span className="ar">صلاح محسن</span>
            </span>
          </h1>
          <p className="hero__lead">{headline}</p>
          <p className="hero__intro">{introduction}</p>
          <div className="hero__actions">
            <Link className="btn btn--lapis" href={action.href}>
              {action.label}
              <Arrow />
            </Link>
            <Link className="btn btn--ghost" href="/#work">
              Explore selected work
            </Link>
          </div>
          {availability ? <p className="availability">{availability}</p> : null}
        </div>

        <div className="stage" data-reveal>
          <LayoutGroup>
            <div className="stage__frame">
              <div className="stage__chrome" aria-hidden="true">
                <i />
                <i />
                <i />
                <span>sample interface</span>
              </div>
              <motion.div
                layout
                transition={spring}
                className="stage__body"
                dir={dir}
                lang={dir === 'rtl' ? 'ar' : 'en'}
              >
                <motion.div layout transition={spring} className="stage__row">
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.h2
                      key={`${dir}-title`}
                      className="stage__title"
                      initial={reduce ? false : { opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={reduce ? undefined : { opacity: 0, y: -8 }}
                      transition={{ duration: reduce ? 0 : 0.18 }}
                    >
                      {t.title}
                    </motion.h2>
                  </AnimatePresence>
                  <motion.span layout transition={spring} className="chip">
                    {t.badge}
                  </motion.span>
                </motion.div>

                <motion.div layout transition={spring} className="stage__field">
                  <label>{t.fieldLabel}</label>
                  <div>{t.fieldValue}</div>
                </motion.div>

                <motion.div layout transition={spring} className="stage__table" role="presentation">
                  <div className="stage__tr stage__tr--head">
                    {t.head.map((cell) => (
                      <span key={cell}>{cell}</span>
                    ))}
                  </div>
                  {t.rows.map((row) => (
                    <div className="stage__tr" key={row[0]}>
                      <span>{row[0]}</span>
                      <span>{row[1]}</span>
                      <span className="stage__status">{row[2]}</span>
                    </div>
                  ))}
                </motion.div>
              </motion.div>
            </div>
          </LayoutGroup>

          <div className="stage__controls">
            <p className="stage__note" aria-live="polite" dir={dir} lang={dir === 'rtl' ? 'ar' : 'en'}>
              {t.note}
            </p>
            <div className="dir-toggle" role="group" aria-label="Preview the layout direction">
              <button type="button" aria-pressed={dir === 'ltr'} onClick={() => setDir('ltr')}>
                EN
              </button>
              <button
                type="button"
                className="ar-btn"
                lang="ar"
                aria-pressed={dir === 'rtl'}
                aria-label="Arabic, right to left"
                onClick={() => setDir('rtl')}
              >
                ع
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
