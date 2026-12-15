import { expect, test, type Page } from '@playwright/test'

const origin = 'http://localhost:3000'

const pages = [
  {
    locale: 'en',
    path: '/',
    dir: 'ltr',
    heading: 'Salah Mohsen',
    intro: 'This site is in English and Arabic.',
    canonical: `${origin}/`,
    ogLocale: 'en_US',
    ogAlternate: 'ar_AR',
  },
  {
    locale: 'ar',
    path: '/ar',
    dir: 'rtl',
    heading: 'صلاح محسن',
    intro: 'الموقع متاح بالعربية والإنجليزية.',
    canonical: `${origin}/ar`,
    ogLocale: 'ar_AR',
    ogAlternate: 'en_US',
  },
] as const

const watchErrors = (page: Page) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => {
    const { url } = message.location()
    if (message.type() === 'error' && !url.endsWith('/favicon.ico')) {
      errors.push(`${message.text()} ${url}`)
    }
  })
  return errors
}

const hydrated = (page: Page) =>
  page.waitForFunction(() => {
    const trigger = document.querySelector('button[aria-haspopup="menu"]')
    return Boolean(trigger && Object.keys(trigger).some((key) => key.startsWith('__reactProps')))
  })

const alternate = (page: Page, hreflang: string) =>
  page.locator(`link[rel="alternate"][hreflang="${hreflang}"]`)

const expectHead = async (page: Page, spec: (typeof pages)[number]) => {
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', spec.canonical)
  await expect(alternate(page, 'en')).toHaveAttribute('href', `${origin}/`)
  await expect(alternate(page, 'ar')).toHaveAttribute('href', `${origin}/ar`)
  await expect(alternate(page, 'x-default')).toHaveAttribute('href', `${origin}/`)
  await expect(page.locator('meta[property="og:locale"]')).toHaveAttribute('content', spec.ogLocale)
  await expect(page.locator('meta[property="og:locale:alternate"]')).toHaveAttribute(
    'content',
    spec.ogAlternate,
  )
}

test.describe('Locale routing', () => {
  for (const spec of pages) {
    test(`${spec.path} is served in ${spec.locale}`, async ({ page, request }) => {
      const html = await (await request.get(`${origin}${spec.path}`)).text()
      expect(html).toContain(`<html lang="${spec.locale}" dir="${spec.dir}"`)

      const errors = watchErrors(page)

      for (const visit of ['goto', 'reload'] as const) {
        await (visit === 'goto' ? page.goto(`${origin}${spec.path}`) : page.reload())

        await expect(page.locator('html')).toHaveAttribute('lang', spec.locale)
        await expect(page.locator('html')).toHaveAttribute('dir', spec.dir)
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(spec.heading)
        await expect(page.getByText(spec.intro)).toBeVisible()
        await expectHead(page, spec)
      }

      expect(errors).toEqual([])
    })
  }

  for (const [path, location] of [
    ['/en', '/'],
    ['/en?q=1', '/?q=1'],
    ['/en/%D9%82%D8%B3%D9%85', '/%D9%82%D8%B3%D9%85'],
  ] as const) {
    test(`${path} redirects permanently to ${location}`, async ({ request }) => {
      const response = await request.get(`${origin}${path}`, { maxRedirects: 0 })

      expect(response.status()).toBe(301)
      expect(response.headers().location).toBe(location)
    })
  }

  test('/en//evil.com never redirects to a protocol-relative URL', async ({ request }) => {
    const first = await request.get(`${origin}/en//evil.com`, { maxRedirects: 0 })
    expect(first.status()).toBe(307)
    expect(first.headers().location).toBe('/en/evil.com')

    const second = await request.get(`${origin}/en/evil.com`, { maxRedirects: 0 })
    expect(second.status()).toBe(301)
    expect(second.headers().location).toBe('/evil.com')
  })

  test('the language switcher keeps the query and flips direction without errors', async ({
    page,
  }) => {
    const errors = watchErrors(page)
    await page.goto(`${origin}/?q=1`)
    await hydrated(page)

    await page.getByRole('button', { name: 'Language: English' }).click()
    await page.getByRole('menuitemradio', { name: 'العربية' }).click()
    await expect(page).toHaveURL(`${origin}/ar?q=1`)
    await expect(page.locator('html')).toHaveAttribute('dir', 'rtl')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('صلاح محسن')
    await expectHead(page, pages[1])

    await page.getByRole('button', { name: 'اللغة: العربية' }).click()
    await page.getByRole('menuitemradio', { name: 'English' }).click()
    await expect(page).toHaveURL(`${origin}/?q=1`)
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.locator('html')).toHaveAttribute('dir', 'ltr')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Salah Mohsen')
    await expectHead(page, pages[0])

    expect(errors).toEqual([])
  })

  for (const [path, locale, title] of [
    ['/xx', 'en', 'Page not found'],
    ['/favicon.nope', 'en', 'Page not found'],
    ['/ar/nope', 'ar', 'الصفحة غير موجودة'],
    ['/ar/admin', 'ar', 'الصفحة غير موجودة'],
  ] as const) {
    test(`${path} is a localized 404`, async ({ page }) => {
      const response = await page.goto(`${origin}${path}`)

      expect(response?.status()).toBe(404)
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(title)
      await expect(page.getByRole('banner')).toBeVisible()
      await expect(page.locator('link[rel="canonical"]')).toHaveCount(0)
    })
  }

  test('Payload keeps /admin and /api outside the locale prefixes', async ({ request }) => {
    const admin = await request.get(`${origin}/admin`, { maxRedirects: 0 })
    expect(admin.status()).toBe(307)
    expect(new URL(admin.headers().location ?? '', origin).pathname).toBe('/admin/login')

    const api = await request.get(`${origin}/api/users/me`)
    expect(api.status()).toBe(200)
    expect(await api.text()).toContain('"user"')
  })
})
