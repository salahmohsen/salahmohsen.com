import { randomUUID } from 'node:crypto'
import { test, expect, type Page } from '@playwright/test'
import { getPayload } from 'payload'
import config from '../../src/payload.config.js'
import { cleanupTestUser, seedTestUser } from './seed-user.test-utils'
import { ownerPost, passages, suggest } from './discovery.test-utils'
import { syntheticTelegram } from '../hermes.test-utils'
import { hermesReader } from '../../src/modules/archive/server/hermes-reader.js'
import { plainTextToLexical } from '../../src/modules/archive/model/entry-text.js'
import type { Entry } from '../../src/payload-types.js'

const origin = 'http://localhost:3000'
const user = { email: randomUUID() + '@example.invalid', password: randomUUID() }
test.use({ launchOptions: { args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'] } })
test.beforeAll(() => seedTestUser(user))
test.afterAll(() => cleanupTestUser(user))

async function open(page: Page, ar: boolean) {
  await page.goto(origin + '/admin?locale=' + (ar ? 'ar' : 'en'))
  const desk = page.locator('.archive-desk')
  await expect(desk).toHaveAttribute('dir', ar ? 'rtl' : 'ltr')
  await desk.getByRole('button', { name: ar ? 'احتمالات' : 'Discoveries' }).click()
  return desk.locator('.discovery')
}

for (const ar of [false, true]) {
  test(
    'approves and withdraws one Telegram read in ' + (ar ? 'Arabic' : 'English'),
    async ({ page }) => {
      const payload = await getPayload({ config })
      const auth = await page.request.post(origin + '/api/users/login', { data: user })
      expect(auth.ok()).toBe(true)
      const { user: owner } = await auth.json()
      const apiKey = randomUUID()
      const agent = await payload.create({
        overrideAccess: true,
        collection: 'agents',
        data: { name: randomUUID(), apiKey, scopedReader: true },
      })
      const entry = await payload.create({
        overrideAccess: true,
        collection: 'entries',
        data: {
          title: randomUUID(),
          kind: 'note',
          body: plainTextToLexical(passages[0]!) as Entry['body'],
        },
      })
      const { host, pin } = syntheticTelegram(payload, owner.id, agent.id, (body) =>
        fetch(origin + '/api/mcp', {
          method: 'POST',
          redirect: 'error',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json, text/event-stream',
            Authorization: 'agents API-Key ' + apiKey,
          },
          body: JSON.stringify(body),
        }),
      )
      const relay = hermesReader(host, pin, [entry.id], 'read')
      try {
        await relay.prepare()
        const review = await open(page, ar)
        await review
          .getByRole('button', { name: ar ? 'دعوات المحادثات' : 'Chat invitations' })
          .click()
        const row = review.locator('section').filter({ hasText: pin.telegramId })
        const approve = row.getByRole('button', {
          name: ar ? 'وافق على القراءة' : 'Approve reading',
        })
        await expect(approve).toBeVisible()
        for (const width of [360, 390, 640, 768, 1024, 1280, 1440, 1536, 1920]) {
          await page.setViewportSize({ width, height: 850 })
          expect(await row.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
        }
        await approve.click()
        const close = row.getByRole('button', { name: ar ? 'اقفل الدعوة' : 'Close invitation' })
        await expect(close).toBeVisible()
        await relay.start()
        const result = await relay.reader.call('reread_original', { entryId: entry.id })
        expect(result.structuredContent.passage).toBe(passages[0])
        await close.click()
        await expect(row).toHaveCount(0)
        await expect(
          review.getByText(ar ? 'مفيش دعوات محادثة حاليًا.' : 'No chat invitations to show.'),
        ).toBeVisible()
        await expect(relay.reader.call('invited_scope')).rejects.toThrow()
      } finally {
        await ownerPost(page.request, { action: 'revoke', agentId: agent.id }, 'invitation')
        await payload.delete({ overrideAccess: true, collection: 'agents', id: agent.id })
        await payload.delete({ overrideAccess: true, collection: 'entries', id: entry.id })
      }
    },
  )

  test(
    'reviews and permanently deletes a private discovery in ' + (ar ? 'Arabic' : 'English'),
    async ({ page, request }) => {
      const tag = randomUUID()
      const payload = await getPayload({ config })
      const owner = page.request
      const auth = await owner.post(origin + '/api/users/login', { data: user })
      expect(auth.ok()).toBe(true)
      const { item, entryIds, agentId } = await suggest(payload, owner, request, tag)
      await page.setViewportSize({ width: ar ? 390 : 1280, height: 850 })
      const review = await open(page, ar)
      const row = review.locator('details').filter({ hasText: tag })
      const show = () => row.locator('summary').click()
      const click = (name: string) => row.getByRole('button', { name, exact: true }).click()
      await show()
      await expect(row.locator('mark')).toHaveText(passages)
      await expect(row).toContainText(item.alternative)
      await expect(row).toContainText(item.objection)
      await expect(row).toContainText(ar ? 'المقطع بيطرح احتمال' : 'Passage suggests a possibility')
      await expect(row.locator('a').first()).toHaveAttribute(
        'href',
        '/admin/collections/entries/' + entryIds[0],
      )
      expect(await review.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
      await click(ar ? 'احتفظ' : 'Keep')
      await expect(review.getByRole('status')).toContainText(ar ? 'اتحفظ' : 'Kept')
      await page.getByRole('button', { name: ar ? 'الرئيسية' : 'Home', exact: true }).click()
      const desk = page.locator('.archive-desk')
      await desk.getByRole('button', { name: ar ? 'تصفّح الأرشيف' : 'Browse archive' }).click()
      const search = desk.locator('.desk-search input')
      await search.fill(tag)
      await search.press('Enter')
      await desk.locator('.pub-reveal-row').filter({ hasText: tag }).first().click()
      const reader = desk.locator('.desk-reading')
      await expect(reader).not.toContainText(item.reading)
      await reader
        .getByRole('button', { name: ar ? 'اعرض القراءات المحفوظة' : 'Show kept readings' })
        .click()
      await reader.locator('.discovery summary').click()
      await expect(reader).toContainText(item.reading)
      await open(page, ar)
      await expect(row).toHaveCount(0)
      await review.getByRole('button', { name: ar ? /محفوظة/ : /Kept/ }).click()
      await show()
      await click(ar ? 'استبعد' : 'Dismiss')
      await expect(review.getByRole('status')).toContainText(ar ? 'تم الاستبعاد' : 'Dismissed')
      await review.getByRole('button', { name: ar ? /مستبعدة/ : /Dismissed/ }).click()
      await show()
      await click(ar ? 'استرجع' : 'Restore')
      await expect(review.getByRole('status')).toContainText(ar ? 'رجع' : 'Restored')
      await review.getByRole('button', { name: ar ? /مقترحة/ : /Suggested/ }).click()
      await show()
      await click(ar ? 'احذف' : 'Delete')
      const dialog = page.getByRole('dialog')
      await expect(dialog).toHaveCSS('direction', ar ? 'rtl' : 'ltr')
      await dialog.getByRole('button', { name: ar ? 'إلغاء' : 'Cancel' }).click()
      await expect(dialog).toHaveCount(0)
      await expect(row).toBeVisible()
      if (ar) {
        await payload.update({
          overrideAccess: true,
          collection: 'entries',
          id: entryIds[0]!,
          data: { title: 'تحرير العنوان ' + tag },
        })
        await open(page, ar)
        const stale = review
          .locator('details')
          .filter({ has: page.getByText('#' + item.id, { exact: true }) })
        await expect(stale).toContainText('الشواهد غير متاحة')
        await stale.locator('summary').click()
        await expect(stale.locator('mark')).toHaveCount(0)
        await expect(review).not.toContainText(item.title)
        await expect(stale.getByRole('button')).toHaveCount(1)
        await stale.getByRole('button', { name: 'احذف' }).click()
      } else await click('Delete')
      await dialog.getByRole('button', { name: ar ? 'احذف نهائيًا' : 'Delete permanently' }).click()
      await expect(review.getByRole('status')).toContainText(ar ? 'اتحذف' : 'deleted')
      const { items } = await ownerPost(owner, { action: 'list' })
      expect(items).not.toContainEqual(expect.objectContaining({ id: item.id }))
      for (const [index, id] of entryIds.entries()) {
        const entry = await payload.findByID({ overrideAccess: true, collection: 'entries', id })
        expect(entry.bodyText).toBe(passages[index])
        await payload.delete({ overrideAccess: true, collection: 'entries', id })
      }
      await payload.delete({ overrideAccess: true, collection: 'agents', id: agentId })
    },
  )
}
