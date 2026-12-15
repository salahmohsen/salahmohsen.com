import type { en } from './en'
import type { Shape } from './shape'

export const ar = {
  core: {
    siteName: 'صلاح محسن',
    language: { menu: 'اللغة: {language}' },
    notFound: {
      title: 'الصفحة غير موجودة',
      body: 'الصفحة التي طلبتها غير موجودة أو تم نقلها.',
      home: 'العودة إلى الرئيسية',
    },
  },
  portfolio: {
    home: {
      title: 'صلاح محسن',
      heading: 'صلاح محسن',
      tagline: 'كتابة ومشاريع وملاحظات.',
      intro: 'الموقع متاح بالعربية والإنجليزية. استخدم قائمة اللغة للتبديل في أي وقت.',
    },
  },
} as const satisfies Shape<typeof en>
