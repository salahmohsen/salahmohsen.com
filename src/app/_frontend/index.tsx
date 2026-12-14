import { createFileRoute } from '@tanstack/react-router'

import { HomePage } from '@/modules/portfolio'

export const Route = createFileRoute('/_frontend/')({
  component: HomePage,
  head: () => ({
    meta: [{ title: 'Salah Mohsen' }],
  }),
})
