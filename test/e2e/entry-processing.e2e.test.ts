import { randomUUID } from 'node:crypto'
import { sql } from '@payloadcms/db-postgres'
import { expect, test } from '@playwright/test'
import { getPayload } from 'payload'
import config from '../../src/payload.config.js'
import type { Entry } from '../../src/payload-types.js'
import { plainTextToLexical } from '../../src/modules/archive/model/entry-text.js'
import { cleanupTestUser, seedTestUser } from './seed-user.test-utils'

const origin = process.env.SERVER_URL ?? 'http://localhost:3000'
const user = { email: randomUUID() + '@example.org', password: randomUUID() }

test.use({ launchOptions: { args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'] } })

test('keeps processing with the saved entry through edits and navigation', async ({ page }) => {
  await seedTestUser(user)
  const payload = await getPayload({ config })
  const title = randomUUID()
  const create = (text: string) =>
    payload.create({
      collection: 'entries',
      data: { title, kind: 'note', body: plainTextToLexical(text) as Entry['body'] },
      overrideAccess: true,
    })
  const first = await create('A synthetic note.')
  const second = await create('ملاحظة للتجربة.')
  try {
    await payload.db.drizzle.execute(sql`UPDATE entries
      SET processing_last_extracted_fingerprint=processing_content_fingerprint,
          processing_last_extracted_at=now(), processing_extraction_version='archive-v2'
      WHERE id=${first.id}`)
    const login = await page.request.post(origin + '/api/users/login', { data: user })
    expect(login.status()).toBe(200)
    const open = (id: number, locale: string) =>
      page.goto(origin + '/admin/collections/entries/' + id + '?locale=' + locale)
    const status = page.locator('.archive-desk').getByRole('status')
    const checkWidths = async () => {
      for (const width of [360, 390, 640, 768, 1024, 1280, 1536, 1920]) {
        await page.setViewportSize({ width, height: 840 })
        expect(await status.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
      }
    }
    await open(first.id, 'en')
    await expect(status).toContainText('Processing complete')
    await checkWidths()
    await open(second.id, 'en')
    await expect(status).toContainText('Processing status unknown')
    await open(first.id, 'ar')
    await expect(status).toContainText('المعالجة خلصت')
    await checkWidths()
    await page.locator('#field-title').fill('تعديل للتجربة')
    await expect(status).toHaveCount(0)
    await page.locator('#action-save').click()
    await expect(status).toContainText('حالة المعالجة مش معروفة')
    await page.getByRole('button', { name: 'حدّث الحالة' }).click()
    await expect(status).toContainText('حالة المعالجة مش معروفة')
  } finally {
    await payload.delete({
      collection: 'entries',
      where: { id: { in: [first.id, second.id] } },
      overrideAccess: true,
    })
    await cleanupTestUser(user)
  }
})
