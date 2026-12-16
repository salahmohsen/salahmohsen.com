import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { login } from './login.test-utils'
import { cleanupTestUser, seedTestUser } from './seed-user.test-utils'

const origin = 'http://localhost:3000'
const archiveUser = { email: 'archive-e2e@payloadcms.com', password: 'test' }
const entryTitle = 'عنوان e2e Entry'
const entryBody = 'نص بالعربية مع English words في المنتصف.'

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

  test('shows the archive dashboard widgets', async () => {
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
    await expect(page.getByText('Archive', { exact: true }).first()).toBeVisible()
    expect(problems).toEqual([])
  })

  test('writes a bilingual entry and moves it to the trash', async () => {
    await page.goto(`${origin}/admin/collections/entries/create`)

    for (const tab of ['Write', 'Context & Links', 'Backlinks']) {
      await expect(page.locator('.tabs-field__tab-button', { hasText: tab })).toBeVisible()
    }

    await page.locator('#field-title').fill(entryTitle)
    await page.locator('#field-kind').click()
    await page.getByRole('option', { name: 'diary' }).click()
    const body = page.locator('#field-body')
    await body.fill(entryBody)
    expect(await body.evaluate((element) => getComputedStyle(element).unicodeBidi)).toBe(
      'plaintext',
    )

    await page.locator('#action-save').click()
    await expect(page).toHaveURL(/\/admin\/collections\/entries\/\d+/)
    await expect(body).toHaveValue(entryBody)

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
