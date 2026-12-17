import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { login } from './login.test-utils'
import { cleanupTestUser, seedTestUser } from './seed-user.test-utils'

const origin = 'http://localhost:3000'
const archiveUser = { email: 'archive-e2e@payloadcms.com', password: 'test' }
const entryTitle = 'عنوان e2e Entry'
const arabicParagraph = 'سنديانة تتحدث بالعربية المصرية'
const englishParagraph = 'An English paragraph about lanterns.'
const arabicQuote = 'قال لي إنه سيأتي غدا'
const arabicItem = 'عنصر عربي أول'
const englishItem = 'second English item'
const expectedBodyText = [
  arabicParagraph,
  englishParagraph,
  `> ${arabicQuote}`,
  `- ${arabicItem}`,
  `- ${englishItem}`,
].join('\n')

const groups = {
  Archive: ['Entries', 'Sources', 'People', 'Life Events', 'Creative Seeds', 'Life Profile'],
  Engine: ['Claims', 'Mentions', 'Connections'],
} as const

test.describe('Archive admin', () => {
  let page: Page
  const problems: string[] = []

  test.beforeAll(async ({ browser }) => {
    await seedTestUser(archiveUser)
    page = await (await browser.newContext()).newPage()
    page.on('console', (message) => {
      if (message.type() === 'error') problems.push(`console: ${message.text()}`)
    })
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
    await login({ page, user: archiveUser })
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    await payload.delete({
      collection: 'entries',
      where: { title: { equals: entryTitle } },
      overrideAccess: true,
      trash: true,
    })
    await cleanupTestUser(archiveUser)
  })

  test('shows the archive dashboard widgets and the Archive and Engine groups', async () => {
    await page.goto(`${origin}/admin`)

    for (const title of [
      'Entries Needing Review',
      'Proposed Life Events',
      'Incubating Creative Seeds',
    ]) {
      await expect(page.getByText(title, { exact: true })).toBeVisible()
    }
    await expect(
      page.getByText(/Widget configuration error|Could not load documents|does not exist/),
    ).toHaveCount(0)

    for (const [group, links] of Object.entries(groups)) {
      const section = page.locator('.nav-group', {
        has: page.locator('.nav-group__toggle', { hasText: new RegExp(`^${group}$`) }),
      })
      await expect(section).toHaveCount(1)
      await expect(section.locator('a.nav__link')).toHaveText(links)
    }
    expect(problems).toEqual([])
  })

  test('writes a bilingual rich entry with calm direction handling', async () => {
    await page.goto(`${origin}/admin/collections/entries/create`)

    for (const tab of ['Write', 'Context & Links', 'Backlinks']) {
      await expect(page.locator('.tabs-field__tab-button', { hasText: tab })).toBeVisible()
    }

    await page.locator('#field-title').fill(entryTitle)
    await page.locator('#field-kind').click()
    await page.getByRole('option', { name: 'diary' }).click()

    const field = page.locator('.entry-body')
    const editor = field.locator('.ContentEditable__root')
    await expect(field.locator('.fixed-toolbar')).toHaveCount(0)
    expect(
      await editor.evaluate((element) => parseFloat(getComputedStyle(element).minHeight)),
    ).toBeGreaterThan(page.viewportSize()!.height * 0.5)

    await editor.click()
    await page.keyboard.type(`${arabicParagraph}\n${englishParagraph}\n> ${arabicQuote}\n`)
    await page.keyboard.type(`- ${arabicItem}\n${englishItem}`)

    const directions = await editor.evaluate((root) =>
      [...root.children].map((block) => ({
        tag: block.tagName,
        direction: getComputedStyle(block).direction,
      })),
    )
    expect(directions).toEqual([
      { tag: 'P', direction: 'rtl' },
      { tag: 'P', direction: 'ltr' },
      { tag: 'BLOCKQUOTE', direction: 'rtl' },
      { tag: 'UL', direction: 'rtl' },
    ])
    const items = editor.locator('li')
    await expect(items).toHaveCount(2)
    for (const index of [0, 1]) {
      expect(
        await items.nth(index).evaluate((element) => getComputedStyle(element).unicodeBidi),
      ).toBe('plaintext')
    }

    await page.locator('#action-save').click()
    await expect(page).toHaveURL(/\/admin\/collections\/entries\/\d+/)
    await expect(page.locator('.entry-body .ContentEditable__root')).toContainText(arabicQuote)

    const payload = await getPayload({ config })
    const saved = await payload.find({
      collection: 'entries',
      where: { title: { equals: entryTitle } },
      overrideAccess: true,
      depth: 0,
    })
    expect(saved.docs[0]?.bodyText).toBe(expectedBodyText)
    expect(problems).toEqual([])
  })

  test('finds the entry by its body text and moves it to the trash', async () => {
    for (const word of ['سنديانة', 'lanterns']) {
      await page.goto(`${origin}/admin/collections/entries?search=${encodeURIComponent(word)}`)
      await expect(page.getByText(entryTitle, { exact: true })).toBeVisible()
    }

    await page.getByRole('link', { name: entryTitle }).first().click()
    await expect(page).toHaveURL(/\/admin\/collections\/entries\/\d+/)
    await expect(page.locator('.entry-body .ContentEditable__root')).toContainText(arabicQuote)
    await page.locator('.doc-controls__popup').click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Confirm' }).click()
    await expect(page).toHaveURL(/\/admin\/collections\/entries(\?.*)?$/)

    await page.goto(`${origin}/admin/collections/entries/trash`)
    await expect(page.getByText(entryTitle, { exact: true })).toBeVisible()
    await page.goto(`${origin}/admin/collections/entries`)
    await expect(page.getByText(entryTitle, { exact: true })).toHaveCount(0)
    expect(problems).toEqual([])
  })
})
