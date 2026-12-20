import { test, expect, Page } from '@playwright/test'
import { login } from './login.test-utils'
import { seedTestUser, cleanupTestUser, testUser } from './seed-user.test-utils'

test.describe('Admin Panel', () => {
  let page: Page

  test.beforeAll(async ({ browser }) => {
    await seedTestUser()

    const context = await browser.newContext()
    page = await context.newPage()

    await login({ page, user: testUser })
  })

  test.afterAll(async () => {
    await cleanupTestUser()
  })

  test('can navigate to dashboard', async () => {
    await page.goto('http://localhost:3000/admin')
    await expect(page).toHaveURL('http://localhost:3000/admin')
    const dashboardArtifact = page.locator('.step-nav__first').first()
    await expect(dashboardArtifact).toBeVisible()
  })

  test('should load Payload admin styles and fonts', async () => {
    await page.goto('http://localhost:3000/admin')

    const payloadFontFamily = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue('--text-body-family').trim(),
    )

    expect(payloadFontFamily).not.toBe('')
    await expect(page.locator('link[href*="fonts.googleapis.com"]')).toHaveCount(2)
  })

  test('can navigate to list view', async () => {
    const users = 'http://localhost:3000/admin/collections/users'
    const response = await page.goto(users)
    expect(response?.status()).toBe(200)
    expect(response?.url()).toBe(users)
    await expect(page).toHaveURL(users + '?limit=10')
    const listViewArtifact = page.locator('h1', { hasText: 'Users' }).first()
    await expect(listViewArtifact).toBeVisible()
  })

  test('can navigate to edit view', async () => {
    await page.goto('http://localhost:3000/admin/collections/users/create')
    await expect(page).toHaveURL(/\/admin\/collections\/users\/[a-zA-Z0-9-_]+/)
    const editViewArtifact = page.locator('input[name="email"]')
    await expect(editViewArtifact).toBeVisible()
  })
})
