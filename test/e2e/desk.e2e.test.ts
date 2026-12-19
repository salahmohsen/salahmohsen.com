import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'
import config from '../../src/payload.config.js'
import { graph, body, quote, when, chapter } from './desk-graph.test-utils'
import { cleanupTestUser, seedTestUser } from './seed-user.test-utils'

const user = { email: 'desk-' + randomUUID() + '@example.org', password: randomUUID() }
const tag = randomUUID()
const bookTitle = 'Synthetic book · كتاب ' + tag
const origin = 'http://localhost:3000'
const title = 'Desk · ' + tag
let book: number
let film: number

test.use({ launchOptions: { args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'] } })

test.beforeAll(async () => {
  await seedTestUser(user)
  const payload = await getPayload({ config })
  book = (
    await payload.create({
      overrideAccess: true,
      collection: 'sources',
      data: { type: 'book', title: bookTitle, edition: { label: 'طبعة ثانية', year: 1998 } },
    })
  ).id
  film = (
    await payload.create({
      overrideAccess: true,
      collection: 'sources',
      data: { type: 'film', title: 'Synthetic film ' + tag },
    })
  ).id
})

test.afterAll(async () => {
  const payload = await getPayload({ config })
  for (const [collection, field] of [
    ['creative-seeds', 'workingQuestion'],
    ['claims', 'statement'],
    ['entries', 'title'],
  ] as const)
    await payload.delete({
      overrideAccess: true,
      collection,
      where: { [field]: { contains: tag } },
      trash: true,
    })
  await payload.delete({
    overrideAccess: true,
    collection: 'encounters',
    where: { source: { in: [book, film] } },
  })
  await payload.delete({
    overrideAccess: true,
    collection: 'sources',
    where: { id: { in: [book, film] } },
  })
  await chapter(tag, false)
  await cleanupTestUser(user)
})

const signIn = async (page: Page) => {
  const response = await page.request.post(origin + '/api/users/login', { data: user })
  expect(response.status()).toBe(200)
}

const dashboard = async (page: Page, ar = false) => {
  await signIn(page)
  await page.goto(origin + '/admin?locale=' + (ar ? 'ar' : 'en'))
  const desk = page.locator('.archive-desk')
  await expect(desk).toHaveAttribute('dir', ar ? 'rtl' : 'ltr')
  await expect(desk.getByRole('alert')).toHaveCount(0)
  return desk
}

for (const ar of [false, true]) {
  test(
    'fits phone through wide desktop and saves dated writing in ' + (ar ? 'Arabic' : 'English'),
    async ({ page }) => {
      const leaked: string[] = []
      page.on('request', (req) => {
        const query = new URL(req.url()).searchParams
        if (query.has('body') || query.has('title')) leaked.push(req.method())
      })
      const desk = await dashboard(page, ar)
      for (const width of [
        360, 379, 380, 381, 390, 640, 768, 863, 864, 865, 1024, 1280, 1440, 1536, 1920,
      ]) {
        await page.setViewportSize({ width, height: 850 })
        expect(await desk.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
      }
      await page.setViewportSize({ width: ar ? 390 : 1280, height: 850 })
      if (ar)
        await page.locator('html').evaluate((node) => {
          node.dataset.theme = 'dark'
          node.dataset.accent = 'blue'
        })
      const tabs = desk.locator('.pub-article-tabs')
      const active = tabs.locator('button[aria-pressed=true]')
      await expect(tabs.getByRole('button')).toHaveCount(4)
      await expect(active).toHaveCSS('box-shadow', 'none')
      await expect(active).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
      await expect(active).toHaveCSS('border-radius', '0px')
      const line = await active.evaluate((button) => {
        const underline = getComputedStyle(button, '::after')
        return {
          height: underline.height,
          bottom: underline.bottom,
          offset: Math.abs(button.getBoundingClientRect().width - parseFloat(underline.width)),
        }
      })
      expect(line).toMatchObject({ height: '2px', bottom: '0px' })
      expect(line.offset).toBeLessThan(1)
      await desk.screenshot({ path: test.info().outputPath('desk.png') })
      await page.setViewportSize({ width: 320, height: 850 })
      const workspace = desk.getByRole('navigation', { name: ar ? 'مساحة العمل' : 'Workspace' })
      await workspace.getByRole('button', { name: ar ? 'الأسئلة' : 'Inquiries' }).click()
      await expect(tabs).toHaveCSS('height', '48px')
      await tabs.getByRole('button', { name: ar ? 'المكتبة' : 'Library' }).click()
      await expect(active).toBeInViewport({ ratio: 1 })
      await workspace.getByRole('button', { name: ar ? 'الرئيسية' : 'Home' }).click()
      await expect(active).toHaveText(ar ? 'أحدث النصوص' : 'Recent writing')
      await expect(tabs).toHaveJSProperty('scrollLeft', 0)
      await page.setViewportSize({ width: ar ? 390 : 1280, height: 850 })
      await desk.locator('textarea').fill(body)

      await desk.locator('form summary').click()
      await desk.locator('[name=title]').fill(title + String(ar))
      await desk.locator('[name=date]').fill(when)
      await desk.locator('button[type=submit]').click()
      await expect(
        desk.getByRole('link', { name: ar ? 'افتح النص' : 'Open writing' }),
      ).toBeVisible()
      await desk.getByRole('button', { name: ar ? 'تصفّح الأرشيف' : 'Browse archive' }).click()
      const dateLabel = ar ? 'ابحث عن نص بتاريخ' : 'Find writing by date'
      await desk.getByRole('button', { name: dateLabel }).click()
      const calendar = page.getByRole('dialog', { name: dateLabel })
      await expect(calendar).toHaveCSS('direction', ar ? 'rtl' : 'ltr')
      await calendar.getByLabel(dateLabel).fill(when)
      await calendar.getByRole('button', { name: ar ? 'طبّق التاريخ' : 'Apply date' }).click()
      await expect(desk.locator('[data-chip-remove=date]')).toBeVisible()
      await expect(
        desk.locator('#desk-content').getByText(title + String(ar), { exact: true }),
      ).toBeVisible()
      const longQuery = 'w'.repeat(240)
      const search = desk.locator('.desk-search input')
      await search.fill(longQuery)
      await search.press('Enter')
      await expect(desk.locator('[data-chip-remove=query]')).toBeVisible()
      await expect(search).toHaveValue(longQuery)
      expect(await desk.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
      await desk.getByRole('button', { name: ar ? 'امسح البحث' : 'Clear search' }).click()
      await expect(desk.locator('[data-chip-remove=query]')).toHaveCount(0)
      await expect(desk.locator('[data-chip-remove=date]')).toBeVisible()
      expect(leaked).toEqual([])
      const payload = await getPayload({ config })
      const { docs } = await payload.find({
        overrideAccess: true,
        collection: 'entries',
        depth: 0,
        where: { title: { equals: title + String(ar) } },
      })
      expect(docs).toMatchObject([
        {
          kind: 'diary',
          language: ar ? 'ar-eg' : 'en',
          bodyText: body,
          writtenAt: when + 'T00:00:00.000Z',
        },
      ])
    },
  )
}

test('keeps book lookup local, logs repeat reads and only creates prose when supplied', async ({
  page,
}) => {
  const actions: string[] = []
  page.on('request', (req) => {
    if (req.url() === origin + '/api/archive/providers') actions.push(req.postDataJSON().action)
  })
  const desk = await dashboard(page)
  await page.setViewportSize({ width: 360, height: 844 })
  await desk.getByRole('button', { name: 'Library' }).click()
  await desk.getByLabel('Title, creator or ISBN').fill(tag)
  await desk.getByRole('button', { name: 'Search locally' }).click()
  const results = desk
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Local results' }) })
    .last()
  await expect(results).toContainText('طبعة ثانية')
  expect(await desk.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
  await results.getByRole('button', { name: 'Log', exact: true }).click()
  const save = desk.getByRole('button', { name: 'Log encounter' })
  await save.click()
  await expect(desk.getByText('Open encounter')).toBeVisible()
  await expect(desk.getByText('Open writing')).toHaveCount(0)
  await results.getByRole('button', { name: 'Log', exact: true }).click()
  await desk.locator('textarea').fill(body)
  await desk.locator('#archive-capture summary').click()
  await desk.locator('[name=title]').fill(title)
  await save.click()
  await expect(desk.getByText('Open writing')).toBeVisible()
  await results.getByRole('button', { name: 'History' }).click()
  await expect(results.getByRole('button', { name: 'Reflect', exact: true })).toHaveCount(2)
  const payload = await getPayload({ config })
  const { docs } = await payload.find({
    overrideAccess: true,
    collection: 'entries',
    depth: 0,
    where: { title: { equals: title } },
  })
  expect(docs).toMatchObject([
    {
      kind: 'reflection',
      bodyText: body,
      encounters: [expect.any(Number)],
      subjects: [{ relationTo: 'sources', value: book }],
    },
  ])
  await desk.getByText('Diary only').click()
  await expect(desk.locator('#desk-content').getByText(title, { exact: true })).toHaveCount(0)
  await desk.getByText('All activity').click()
  await expect(desk.locator('#desk-content').getByText(title, { exact: true })).toBeVisible()
  await desk.getByText('Trakt watches and ratings').click()
  await desk.getByText('Check status').click()
  await expect(desk.getByText('unconfigured')).toBeVisible()
  expect(actions).toEqual(['local', 'status'])
})

test('follows both sides, distinguishes counterevidence and reverses dismissal', async ({
  page,
}) => {
  await chapter(tag, true)
  const { entry, left, edge, seed } = await graph(tag, book)
  await signIn(page)
  const context = page.locator('.archive-desk')
  const open = async (path: string) => {
    await page.goto(origin + '/admin/collections/' + path)
    await context.locator('summary').click()
    await expect(context.locator('mark').first()).toHaveText(quote)
    await expect(context.locator('blockquote').first()).toHaveText(body)
    await expect(context).toContainText('Synthetic speaker')
  }
  await open('entries/' + entry)
  await expect(context).toContainText('hunch' + tag)
  await open('claims/' + left.claim)
  await expect(context).toContainText('Mar 16, 2026')
  await expect(context.locator('small').filter({ hasText: 'Synthetic speaker' })).toContainText(
    'Exact date · ' + tag,
  )
  await open('connections/' + edge)
  await expect(context.locator('mark')).toHaveCount(2)
  await expect(context).toContainText('Limited scope')
  await page.setViewportSize({ width: 390, height: 844 })
  await open('creative-seeds/' + seed)
  await expect(
    context
      .locator('section')
      .filter({ has: page.getByRole('heading', { name: 'Counterevidence' }) })
      .last(),
  ).toContainText('reject' + tag)
  await expect(context).toContainText('Limited scope')
  await expect(context.locator('mark')).toHaveCount(5)
  for (const [action, status] of [
    ['Dismiss', 'dismissed'],
    ['Restore', 'incubating'],
  ]) {
    await context.getByRole('button', { name: action, exact: true }).click()
    await page.locator('#action-save').click()
    await expect(page.getByText(/updated successfully/i)).toBeVisible()
    const payload = await getPayload({ config })
    expect(
      (
        await payload.findByID({
          overrideAccess: true,
          collection: 'creative-seeds',
          id: seed,
          depth: 0,
        })
      ).status,
    ).toBe(status)
    await open('creative-seeds/' + seed)
  }
  const payload = await getPayload({ config })
  await payload.update({
    collection: 'entries',
    id: entry,
    data: { title: 'Revised ' + tag },
    overrideAccess: true,
  })
  await page.goto(origin + '/admin/collections/claims/' + left.claim)
  await context.locator('summary').click()
  await expect(context).toContainText('Exact passage unavailable')
  await expect(context.locator('mark')).toHaveCount(0)
  await expect(context).not.toContainText('Synthetic speaker')
})

test('reflects in Arabic on one Trakt watch without logging it again', async ({ page }) => {
  const payload = await getPayload({ config })
  const watch = await payload.create({
    collection: 'encounters',
    overrideAccess: true,
    data: {
      source: film,
      activity: 'watched',
      origin: 'trakt',
      datePrecision: 'exact',
      occurredAt: when,
    },
  })
  const desk = await dashboard(page, true)
  await desk.getByRole('button', { name: 'المكتبة' }).click()
  const work = desk
    .locator('.archive-line')
    .filter({ hasText: 'Synthetic film ' + tag })
    .last()
  await expect(work).toContainText('Trakt')
  await expect(work.getByRole('button', { name: 'سجّل', exact: true })).toHaveCount(0)
  await work.getByRole('button', { name: 'السجل' }).click()
  await work.getByRole('button', { name: 'اكتب تأملًا' }).click()
  await desk.locator('textarea').fill(body)
  await desk.locator('#archive-capture summary').click()
  const reflection = 'مشاهدة ' + tag
  await desk.locator('[name=title]').fill(reflection)
  await desk.getByRole('button', { name: 'احفظ النص' }).click()
  await expect(desk.getByText('افتح النص')).toBeVisible()
  const { docs } = await payload.find({
    collection: 'entries',
    overrideAccess: true,
    depth: 0,
    where: { title: { equals: reflection } },
  })
  expect(docs).toMatchObject([{ kind: 'reflection', encounters: [watch.id] }])
  const { totalDocs } = await payload.count({
    collection: 'encounters',
    overrideAccess: true,
    where: { source: { equals: film } },
  })
  expect(totalDocs).toBe(1)
})

test('keeps searches and drafts private, restores keyboard position and respects Arabic arrows', async ({
  page,
}) => {
  const payload = await getPayload({ config })
  const needle = 'خصوصية ' + tag
  const thread = 'Mail ' + tag
  const data = {
    title: thread,
    kind: 'correspondence' as const,
    occurredAt: '2099-01-01',
    correspondence: {
      channel: 'email' as const,
      messages: [{ direction: 'outbound' as const, sentAt: '2099-01-01', body: needle }],
    },
  }
  await payload.create({ collection: 'entries', data, overrideAccess: true })
  const desk = await dashboard(page, true)
  const urls: string[] = []
  page.on('request', (req) => urls.push(decodeURI(req.url())))
  const initial = page.url()
  const history = await page.evaluate(() => window.history.length)
  const draft = desk.locator('#archive-capture textarea')
  await draft.fill(needle)
  await expect(desk).not.toContainText(thread)
  await desk.getByRole('button', { name: 'تصفّح الأرشيف' }).click()
  const search = desk.locator('.desk-search input')
  await search.fill(thread)
  await search.press('Enter')
  const row = desk.locator('.pub-reveal-row').filter({ hasText: thread })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText('عاين المراسلات')
  await expect(row).not.toContainText(needle)
  await row.focus()
  const y = await page.evaluate(() => window.scrollY)
  await row.press('Enter')
  await expect(desk.locator('.desk-body')).toContainText(needle)
  await expect(desk.getByRole('button', { name: 'ثبّت على المكتب' })).toHaveCount(0)
  await desk.getByRole('button', { name: 'ارجع', exact: true }).click()
  await expect(row).toBeFocused()
  expect(await page.evaluate(() => window.scrollY)).toBe(y)
  await expect(search).toHaveValue(thread)
  const filters = desk.locator('.desk-filters')
  const add = filters.getByRole('button', { name: 'أضف فلتر' })
  await add.click()
  const kind = filters.getByRole('menuitem', { name: 'النوع' })
  await expect(kind).toHaveCSS('direction', 'rtl')
  await kind.click()
  const correspondence = filters.getByRole('menuitemradio', { name: /مراسلات/ })
  await expect(correspondence).toContainText('١')
  await correspondence.click()
  await expect(filters.locator('[data-chip-remove=kind]')).toBeVisible()
  await expect(row).toHaveCount(1)
  await add.press('Enter')
  await filters.getByRole('menuitem', { name: 'السنة' }).click()
  await filters.getByRole('menuitemradio').first().click()
  await expect(filters.locator('[data-chip-remove=date]')).toBeVisible()
  await filters.locator('[data-chip-remove=kind]').click()
  await expect(filters.locator('[data-chip-remove=kind]')).toHaveCount(0)
  await expect(search).toHaveValue(thread)
  await filters.getByRole('button', { name: 'امسح الكل' }).click()
  await expect(search).toHaveValue('')
  await expect(filters.locator('[data-chip-remove]')).toHaveCount(0)
  await desk.getByRole('button', { name: 'المكتبة' }).click()
  const books = desk.getByRole('button', { name: 'كتب', exact: true })
  await books.focus()
  await books.press('ArrowLeft')
  await expect(desk.getByRole('button', { name: 'أفلام', exact: true })).toBeFocused()
  await desk.getByRole('button', { name: 'أحدث النصوص' }).click()
  await expect(draft).toHaveValue(needle)
  expect(page.url()).toBe(initial)
  expect(await page.evaluate(() => window.history.length)).toBe(history)
  expect(urls.some((url) => url.includes(tag) || url.includes('where['))).toBe(false)
})
