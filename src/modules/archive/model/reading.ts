import { z } from 'zod'
import type { Writing } from './browse'
export const readingPath = '/archive/reading'
export const readRequest = z.strictObject({ entry: z.int().positive(), compare: z.boolean() })
export type Original = {
  text: string
  images: { id: number; src: string; description: string }[]
  linked: boolean
}
export type Ground = {
  id: number
  entry: number
  date: string | null
  precision: string
  title: string
  quote: string
  context: string
  voice: string
  speaker: string | null
  stance: string | null
}
export type Comparison = {
  id: number
  status: string
  kind: string
  rationale: string | null
  qualification: string | null
  left: Ground
  right: Ground
  total: number
}
export type BookMark = { item: Writing; original: Original }
