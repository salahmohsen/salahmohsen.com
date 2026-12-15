import sharp from 'sharp'
import { getPayload, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import config from '@/payload.config'

const englishAlt = 'English alt'
const arabicAlt = 'نص بديل بالعربية'

describe('media alt localization', () => {
  let payload: Payload
  let id: number

  const read = (options: { locale: 'en' | 'ar' | 'all'; fallbackLocale?: false }) =>
    payload.findByID({ collection: 'media', id, overrideAccess: false, ...options })

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    const png = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#336699' },
    })
      .png()
      .toBuffer()
    const doc = await payload.create({
      collection: 'media',
      locale: 'en',
      data: { alt: englishAlt },
      file: { data: png, mimetype: 'image/png', name: 'localized.png', size: png.length },
      overrideAccess: true,
    })
    id = doc.id
  })

  afterAll(async () => {
    await payload.delete({ collection: 'media', id, overrideAccess: true })
  })

  it('stores the English alt on create', async () => {
    expect((await read({ locale: 'en' })).alt).toBe(englishAlt)
  })

  it('falls back to English when the Arabic alt is missing', async () => {
    expect((await read({ locale: 'ar' })).alt).toBe(englishAlt)
  })

  it('returns no alt for Arabic when fallback is off', async () => {
    expect((await read({ locale: 'ar', fallbackLocale: false })).alt ?? null).toBeNull()
  })

  it('keeps each locale separate after an Arabic update', async () => {
    await payload.update({
      collection: 'media',
      id,
      locale: 'ar',
      data: { alt: arabicAlt },
      overrideAccess: true,
    })

    expect((await read({ locale: 'en' })).alt).toBe(englishAlt)
    expect((await read({ locale: 'ar' })).alt).toBe(arabicAlt)
    expect((await read({ locale: 'all' })).alt).toEqual({ en: englishAlt, ar: arabicAlt })
  })
})
