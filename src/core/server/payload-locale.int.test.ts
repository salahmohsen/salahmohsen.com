import sharp from 'sharp'
import { getPayload, type Payload } from 'payload'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import config from '@/payload.config'
import type { Media } from '@/payload-types'

import { localeOptions, type NullableLocalized } from './payload-locale'

const englishAlt = 'Bridge English alt'
const arabicAlt = 'نص بديل للجسر'

describe('localeOptions', () => {
  let payload: Payload
  let id: number

  const read = (...options: Parameters<typeof localeOptions>) =>
    payload.findByID({ collection: 'media', id, ...localeOptions(...options) })

  beforeAll(async () => {
    payload = await getPayload({ config: await config })
    const png = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#663399' },
    })
      .png()
      .toBuffer()
    const doc = await payload.create({
      collection: 'media',
      locale: 'en',
      data: { alt: englishAlt },
      file: { data: png, mimetype: 'image/png', name: 'bridge.png', size: png.length },
      overrideAccess: true,
    })
    id = doc.id
  })

  afterAll(async () => {
    await payload.delete({ collection: 'media', id, overrideAccess: true })
  })

  it('backs up a missing Arabic translation with English by default', async () => {
    expect((await read('ar')).alt).toBe(englishAlt)
  })

  it('leaves a missing translation out when the fallback is off', async () => {
    const doc: NullableLocalized<Media, 'alt'> = await read('ar', false)

    expect(doc.alt ?? null).toBeNull()
  })

  it('reads the Arabic translation once it exists', async () => {
    await payload.update({
      collection: 'media',
      id,
      locale: 'ar',
      data: { alt: arabicAlt },
      overrideAccess: true,
    })

    expect((await read('ar', false)).alt).toBe(arabicAlt)
    expect((await read('en')).alt).toBe(englishAlt)
  })

  it('applies collection access rules to an anonymous reader', async () => {
    await expect(payload.find({ collection: 'users', ...localeOptions('en') })).rejects.toThrow(
      'not allowed',
    )
  })
})
