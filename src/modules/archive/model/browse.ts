import { z } from 'zod'
import { entryKinds } from './archive-options'

export const browsePath = '/archive/browse'
export const filters = z.strictObject({
  query: z.string().trim().max(240).default(''),
  pin: z.int().positive().optional(),
  kind: z.enum(entryKinds).optional(),
  date: z
    .string()
    .regex(/^\d{4}(?:-\d{2}-\d{2})?$/)
    .optional(),
  oldest: z.boolean().default(false),
  page: z.int().positive().default(1),
})
export type Filter = z.input<typeof filters>
export type Writing = {
  id: number
  kind: (typeof entryKinds)[number]
  title: string
  excerpt: string
  photos?: string[]
  date: string | null
  precision: string | null
}
export type Preview = { id: number; url: string }
export const chosenCover = (cover: Preview | undefined, item: Writing) =>
  cover?.id === item.id ? cover.url : undefined
export type Shelf = {
  items: Writing[]
  total: number
  pages: number
  page: number
  years: Record<string, number>
  kinds: Partial<Record<Writing['kind'], number>>
}
