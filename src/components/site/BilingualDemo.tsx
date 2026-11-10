'use client'

import { useState } from 'react'
import { Badge } from '@/components/arc/badge/badge'
import SegmentedControl from '@/components/arc/segmented-control/segmented-control'
import styles from './BilingualDemo.module.css'

const copy = {
  ltr: {
    title: 'Client orders',
    badge: 'Live',
    head: ['Client', 'Project', 'Status'],
    rows: [
      ['Nile Studio', 'Booking site', 'In review'],
      ['Orchard Labs', 'Admin dashboard', 'Building'],
      ['Haya Clinic', 'Patient portal', 'Shipped'],
    ],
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
    note: 'نفس المكوّن، من اليمين إلى اليسار.',
  },
}

const options = [
  { value: 'ltr', label: 'English' },
  { value: 'rtl', label: 'العربية' },
]

export function BilingualDemo() {
  const [dir, setDir] = useState<'ltr' | 'rtl'>('ltr')
  const t = copy[dir]

  return (
    <div className={styles.demo}>
      <div className={styles.surface} dir={dir} lang={dir === 'rtl' ? 'ar' : 'en'}>
        <div className={styles.head}>
          <h2 className={styles.title}>{t.title}</h2>
          <Badge tone="success" dot>
            {t.badge}
          </Badge>
        </div>
        <table className={styles.table}>
          <thead>
            <tr>
              {t.head.map((cell) => (
                <th key={cell} scope="col">
                  {cell}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {t.rows.map((row) => (
              <tr key={row[2]}>
                {row.map((cell) => (
                  <td key={cell}>{cell}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p className={styles.note} aria-live="polite">
          {t.note}
        </p>
      </div>
      <SegmentedControl
        label="Preview the layout direction"
        options={options}
        value={dir}
        onValueChange={(value) => setDir(value as 'ltr' | 'rtl')}
      />
    </div>
  )
}
