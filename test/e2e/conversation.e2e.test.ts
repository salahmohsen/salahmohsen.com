import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { getPayload, handleEndpoints } from 'payload'
import { z } from 'zod'
import config from '../../src/payload.config.js'
import { conversationEndpoints } from '../../src/modules/archive/collections/conversation/endpoints.js'
import type { Broker } from '../../src/modules/archive/collections/conversation/broker.js'
import {
  conversationPath,
  control,
  type Control,
} from '../../src/modules/archive/model/conversation.js'
import { capturePath } from '../../src/modules/archive/model/capture.js'

const origin = 'http://localhost:3000'
const url = origin + '/api' + conversationPath
const user = { email: randomUUID() + '@example.org', password: randomUUID() }
const instance = randomUUID()
const anchor = 'synthetic garden'
const title = randomUUID()
let owner: number
let routes: ReturnType<typeof conversationEndpoints>
let infer: Broker['infer']
const asks: Control[] = []

test.use({ launchOptions: { args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'] } })

test.beforeAll(async () => {
  const payload = await getPayload({ config })
  owner = (await payload.create({ collection: 'users', data: user, overrideAccess: true })).id
  routes = conversationEndpoints(owner, {
    inspect: async (admission) => ({ ...admission, owner, instance, binding: 'desk' }),
    infer: (...args) => infer(...args),
  })
  payload.config.endpoints.unshift(...routes)
})

test.afterAll(async () => {
  const payload = await getPayload({ config })
  payload.config.endpoints = payload.config.endpoints.filter(
    (endpoint) => !routes.some((route) => route === endpoint),
  )
  await payload.delete({
    collection: 'entries',
    where: { title: { equals: title } },
    trash: true,
    overrideAccess: true,
  })
  await payload.delete({ collection: 'users', id: owner, overrideAccess: true })
})

async function access(page: Page, action: 'grant' | 'disconnect') {
  const cookies = await page.context().cookies(origin)
  const cookie = cookies.map(({ name, value }) => name + '=' + value).join('; ')
  const response = await handleEndpoints({
    config,
    request: new Request(url, {
      method: 'POST',
      headers: { origin, cookie, 'content-type': 'application/json' },
      body: JSON.stringify({
        action,
        environment: 'dashboard',
        scope: action === 'grant' ? 'writing' : undefined,
      }),
    }),
  })
  expect(response.status).toBe(200)
}

test.beforeEach(async ({ page }) => {
  asks.length = 0
  expect((await page.request.post(origin + '/api/users/login', { data: user })).status()).toBe(200)
  await access(page, 'grant')
  await page.route(url, async (route) => {
    const req = route.request()
    const body = control.parse(req.postDataJSON())
    if (body.action === 'ask') asks.push(body)
    const request = new Request(req.url(), {
      method: req.method(),
      headers: await req.allHeaders(),
      body: req.postData(),
    })
    const response = await handleEndpoints({ config, request })
    await route.fulfill({ status: response.status, json: await response.json() })
  })
})

test.afterEach(async ({ page }) => {
  await access(page, 'disconnect')
})

async function openPanel(page: Page, ar = false) {
  await page.goto(origin + '/admin?locale=' + (ar ? 'ar' : 'en'))
  const desk = page.locator('.archive-desk')
  const open = desk.getByRole('button', { name: ar ? 'محادثة' : 'Conversation', exact: true })
  await open.press('Enter')
  const panel = desk.locator('#desk-content')
  const field = panel.getByRole('textbox')
  await expect(field).toBeEditable()
  return {
    desk,
    panel,
    field,
    log: panel.getByRole('log'),
    fresh: panel.getByRole('button', { name: ar ? 'محادثة جديدة' : 'New conversation' }),
  }
}

async function writing(page: Page) {
  const response = await page.request.post(origin + '/api' + capturePath, {
    headers: { Origin: origin },
    data: {
      action: 'write',
      date: '2018-02-03',
      kind: 'note',
      writing: {
        title,
        writtenAt: '2024-04-12',
        language: 'en',
        body: 'A ' + anchor + ' by the river.',
      },
    },
  })
  expect(response.status()).toBe(200)
  const { entry } = z.object({ entry: z.number() }).parse(await response.json())
  const payload = await getPayload({ config })
  await payload.update({
    collection: 'entries',
    id: entry,
    data: { occurredAt: '2018-02-03', datePrecision: 'circa' },
    overrideAccess: true,
  })
  return entry
}

for (const ar of [false, true]) {
  test(
    'keeps the released reading and dates intact in ' + (ar ? 'Arabic' : 'English'),
    async ({ page }) => {
      const entryId = await writing(page)
      const reading = ar
        ? 'يمكن اللي اتغيّر هو نظرتك للمكان. وصفك للنهر هنا مش كفاية عشان نعرف الحديقة نفسها اتغيّرت ولا لأ.'
        : 'What changed might be the way you saw the garden. The description of the river alone leaves open whether the place itself changed.'
      infer = async (_, { steps }) => {
        if (!steps.length) return { call: 'one', name: 'reread_original', input: { entryId } }
        const { handle } = z.object({ handle: z.uuid() }).parse(steps[0]?.result)
        return { answer: JSON.stringify({ reading, sources: [{ handle, anchor }] }) }
      }
      const { panel, field, log, desk } = await openPanel(page, ar)
      const question = ar
        ? 'إيه اللي اتغيّر في وصف الحديقة جنب النهر؟'
        : 'What changed in the description of the garden by the river?'
      await field.fill(question)
      await field.press('Control+Enter')
      await expect(log).toContainText(reading)
      await expect(log.getByRole('article')).toBeFocused()
      await expect(log).toContainText(
        ar
          ? 'الكتابة المسجلة 2024-04-12 · السياق ≈ 2018'
          : 'recorded writing 2024-04-12 · context ≈ 2018',
      )
      await expect(log.getByText('[2, 18)', { exact: true })).toHaveAttribute('dir', 'ltr')
      await expect(log).not.toContainText(anchor)
      await expect(log.getByRole('link')).toHaveCount(0)
      await expect(field).toHaveValue('')
      await page.keyboard.press('Tab')
      await expect(field).toBeFocused()
      for (const width of [320, 360, 390, 575, 576, 577, 640, 768, 1024, 1280, 1440, 1536, 1920]) {
        await page.setViewportSize({ width, height: 900 })
        expect(await desk.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
        if (width === 390 || width === 1440) {
          await page.locator('html').evaluate(
            (node, dark) => {
              node.dataset.theme = dark ? 'dark' : 'light'
              node.dataset.accent = dark ? 'blue' : 'neutral'
            },
            ar === (width === 390),
          )
          await panel.screenshot({
            path:
              'test-results/integrations-conversation-' +
              (ar ? 'ar-' : 'en-') +
              width +
              '-reply.png',
          })
        }
      }
    },
  )
}

test('uses only the latest continuation, then clears an idle conversation', async ({ page }) => {
  await page.clock.install()
  const { field, log, panel, fresh } = await openPanel(page)
  const prose = 'Passages checked\nTry 3 themes on 2026-01-15. Source material might help.'
  infer = async () => ({ answer: prose })
  await field.fill('First line')
  await field.press('Enter')
  await field.pressSequentially('Second line')
  expect(asks).toHaveLength(0)
  await field.press('Meta+Enter')
  await expect(log.locator('p')).toHaveText(prose)
  await expect(log.locator('a, button, .conversation-location')).toHaveCount(0)
  expect(asks).toEqual([{ action: 'ask', question: 'First line\nSecond line' }])
  await page.clock.fastForward('09:00')
  infer = async (_, { steps }) =>
    steps.length
      ? { answer: JSON.stringify({ insufficient: true }) }
      : { call: 'browse', name: 'browse_originals', input: {} }
  await field.fill('What else?')
  await field.press('Control+Enter')
  await expect(log).toContainText('Could we narrow the question?')
  expect(asks[1]).toEqual({
    action: 'ask',
    question: 'What else?',
    continuation: expect.any(String),
  })
  await page.clock.fastForward('01:01')
  await expect(log.getByRole('article')).toHaveCount(2)
  await page.clock.fastForward('09:00')
  await expect(panel.getByRole('alert')).toContainText('ten minutes')
  await expect(log).toBeEmpty()
  await expect(fresh).toBeFocused()
  await fresh.press('Enter')
  await expect(field).toBeFocused()
  await field.fill('Start again')
  await field.press('Control+Enter')
  await expect(log).toContainText('Could we narrow the question?')
  expect(asks[2]).toEqual({ action: 'ask', question: 'Start again' })
})

test('submits once and discards an outstanding answer on reset', async ({ page }) => {
  const { field, panel, fresh, log } = await openPanel(page)
  let release!: () => void
  const held = new Promise<void>((resolve) => {
    release = resolve
  })
  const started = new Promise<void>((resolve) => {
    infer = async () => {
      resolve()
      await held
      return { answer: 'Earlier reply' }
    }
  })
  await field.fill('Earlier question')
  await field.press('Control+Enter')
  await started
  await field.press('Control+Enter')
  await expect(field).not.toBeEditable()
  await expect(panel.getByRole('status')).toContainText('Waiting')
  await expect(log).toBeEmpty()
  await expect(panel.getByRole('button', { name: 'Send' })).toBeDisabled()
  expect(asks).toHaveLength(1)
  const aborted = page.waitForEvent('requestfailed', (req) => req.url() === url)
  await fresh.click()
  release()
  await aborted
  await expect(field).toHaveValue('')
  await expect(field).toBeFocused()
  infer = async () => ({ answer: 'New reply' })
  await field.fill('New question')
  await field.press('Control+Enter')
  await expect(log).toContainText('New reply')
  await expect(panel).not.toContainText('Earlier')
  expect(asks[1]).toEqual({ action: 'ask', question: 'New question' })
})

test('withholds unsupported references and recovers from interrupted delivery without replay', async ({
  page,
}) => {
  const { field, log, panel, fresh } = await openPanel(page)
  infer = async () => ({ answer: 'Entry #123: hidden material' })
  await field.fill('Check a date')
  await field.press('Control+Enter')
  await expect(panel.getByRole('alert')).toContainText('No reply')
  await expect(panel).not.toContainText(/hidden material|Unavailable|Check a date/u)
  await fresh.click()
  await expect(field).toBeEditable()
  await page.route(url, (route) => route.abort('connectionclosed'), { times: 1 })
  await field.fill('Interrupted')
  await field.press('Control+Enter')
  await expect(panel.getByRole('alert')).toContainText('No reply')
  await expect(log).toBeEmpty()
  await fresh.click()
  await expect(field).toHaveValue('')
  expect(asks).toHaveLength(1)
})

test.describe('touch', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  test('wraps mixed text and clears private content on loss of access', async ({ page }) => {
    const { field, panel, log, fresh } = await openPanel(page, true)
    const marker = 'Mixed' + '0'.repeat(200)
    const question = 'فاكر ' + marker + '؟'
    infer = async () => ({ answer: 'خلّينا نبدأ من هنا.\n' + marker })
    await field.fill(question)
    const send = panel.getByRole('button', { name: 'ابعت' })
    expect(
      await send.evaluate((node) => node.getBoundingClientRect().height),
    ).toBeGreaterThanOrEqual(44)
    expect(
      await field.evaluate((node) => parseFloat(getComputedStyle(node).fontSize)),
    ).toBeGreaterThanOrEqual(16)
    await send.tap()
    await expect(log).toContainText('خلّينا')
    expect(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
    expect(
      await page.evaluate(() =>
        JSON.stringify([localStorage, sessionStorage, location.href, history.state]),
      ),
    ).not.toContain(marker)
    await access(page, 'disconnect')
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(log).toBeEmpty()
    await expect(panel.getByRole('alert')).toBeVisible()
    await expect(panel).not.toContainText(marker)
    await fresh.tap()
    await expect(panel.getByRole('alert')).toBeVisible()
    await expect(field).toHaveCount(0)
    await access(page, 'grant')
    await fresh.tap()
    await expect(field).toHaveValue('')
    await expect(log).toBeEmpty()
  })
})

test('drops earlier turns, drafts and continuation when leaving the panel', async ({ page }) => {
  const { field, desk, log } = await openPanel(page)
  infer = async (_, { messages }) => ({ answer: 'Reply to ' + messages.at(-1)?.text })
  for (const word of ['one', 'two', 'three', 'four', 'five']) {
    await field.fill(word)
    await field.press('Control+Enter')
    await expect(log).toContainText('Reply to ' + word)
  }
  await expect(log.getByRole('article')).toHaveCount(4)
  await expect(log).not.toContainText('Reply to one')
  await field.fill('Unsent draft')
  await desk.getByRole('button', { name: 'Home', exact: true }).click()
  await expect(log).toHaveCount(0)
  await desk.getByRole('button', { name: 'Conversation', exact: true }).click()
  await expect(log).toBeEmpty()
  await expect(field).toHaveValue('')
  await field.fill('Return')
  await field.press('Control+Enter')
  await expect(log).toContainText('Reply to Return')
  expect(asks.at(-1)).toEqual({ action: 'ask', question: 'Return' })
})
