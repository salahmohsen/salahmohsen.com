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

import { deferred } from '../conversation.test-utils.js'

const origin = 'http://localhost:3000'
const url = origin + '/api' + conversationPath
const user = { email: randomUUID() + '@example.org', password: randomUUID() }
const instance = randomUUID()
const anchor = 'synthetic garden'
const originalText =
  'A ' + anchor + ' ' + 'Sunflowers. '.repeat(180) + '🌳 جنب النهر by the river. فُلك'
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
  await page.context().route(url, async (route) => {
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
        body: originalText,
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

async function readSource(page: Page, ar: boolean) {
  const popup = page.waitForEvent('popup')
  await page.keyboard.press('Enter')
  const reader = await popup
  const body = reader.locator('.desk-body')
  await expect(body).toHaveText(originalText)
  await expect(reader.locator('mark')).toHaveText(anchor)
  await expect(reader.locator('.archive-desk')).toHaveAttribute('dir', ar ? 'rtl' : 'ltr')
  const next = reader.getByRole('button', { name: ar ? 'التالي' : 'Next', exact: true })
  await next.press('Enter')
  await expect(reader.locator('mark')).toHaveText('جنب النهر')
  await expect(reader.locator('mark')).toBeInViewport()
  await expect(body).toHaveText(originalText)
  for (const width of [360, 390, 640, 768, 1024, 1280, 1440, 1536, 1920]) {
    await reader.setViewportSize({ width, height: 844 })
    expect(await body.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
  }
  await reader.getByRole('button', { name: ar ? 'السابق' : 'Previous', exact: true }).press('Enter')
  await expect(reader.locator('mark')).toHaveText(anchor)
  await reader.close()
}

for (const ar of [false, true]) {
  test(
    'links all fifteen originals in a deep ' + (ar ? 'Arabic' : 'English') + ' reply',
    async ({ page }) => {
      const entries: number[] = []
      for (let index = 0; index < 15; index++) entries.push(await writing(page))
      const text = ar
        ? 'يمكن اللي اتغير هو إحساسك بالمكان. لسه مش واضح إذا كانت الجنينة نفسها اتغيرت.'
        : 'The garden may have felt different even if the river stayed much the same.'
      infer = async (_, { steps, final }) => {
        if (!final)
          return {
            call: String(steps.length),
            name: 'reread_original',
            input: { entryId: entries[steps.length] },
          }
        const sources = steps.map(({ result }) => ({
          handle: z.object({ handle: z.uuid() }).parse(result).handle,
          anchor,
        }))
        const claims = Array.from({ length: 40 }, (_, index) => ({
          text,
          sources: [sources[index % 15], sources[(index + 1) % 15]],
        }))
        return { answer: JSON.stringify({ claims }) }
      }
      const { field, log } = await openPanel(page, ar)
      await field.fill(ar ? 'إيه اللي اتغير؟' : 'What changed?')
      await field.press('Control+Enter')
      const links = log.getByRole('link')
      await expect(links).toHaveCount(15)
      expect(
        new Set(await links.evaluateAll((nodes) => nodes.map((node) => node.getAttribute('href'))))
          .size,
      ).toBe(15)
      expect((await log.innerText()).split(text)).toHaveLength(41)
    },
  )

  test(
    'keeps the released reading and dates intact in ' + (ar ? 'Arabic' : 'English'),
    async ({ page }) => {
      const entryId = await writing(page)
      const first = ar
        ? 'يمكن اللي اتغيّر هو نظرتك للمكان.'
        : 'What changed might be the way you saw the garden.'
      const second = ar
        ? 'وصفك للنهر هنا مش كفاية عشان نعرف الحديقة نفسها اتغيّرت ولا لأ.'
        : 'The description of the river alone leaves open whether the place itself changed.'
      const reading = ar
        ? first + ' [١]\n\n' + second + ' [٢]'
        : first + ' [1]\n\n' + second + ' [2]'
      infer = async (_, { steps }) => {
        if (!steps.length) return { call: 'one', name: 'reread_original', input: { entryId } }
        const { handle } = z.object({ handle: z.uuid() }).parse(steps[0]?.result)
        return {
          answer: JSON.stringify({
            claims: [
              {
                text: first,
                sources: [
                  { handle, anchor },
                  { handle, anchor },
                ],
              },
              { text: second, sources: [{ handle, anchor: 'جنب النهر' }] },
            ],
          }),
        }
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
      const firstSpan = log.getByText(ar ? '[١] [2, 18)' : '[1] [2, 18)', { exact: true })
      await expect(firstSpan).toHaveAttribute('dir', 'ltr')
      const river = Array.from(originalText.split('جنب النهر')[0]!).length
      const secondSpan = log.getByText((ar ? '[٢]' : '[2]') + ` [${river}, ${river + 9})`, {
        exact: true,
      })
      await expect(secondSpan).toHaveAttribute('dir', 'ltr')
      await expect(log).not.toContainText(anchor)
      const link = log.getByRole('link')
      await expect(link).toHaveCount(1)
      await expect(link).toContainText(ar ? 'مقطعين' : '2 passages')
      await expect(link).toHaveAttribute(
        'href',
        /^\/admin\?read=source&locale=(ar|en)#source=[0-9a-f-]{36}$/u,
      )
      await expect(field).toHaveValue('')
      await page.keyboard.press('Tab')
      await expect(link).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(field).toBeFocused()
      await field.fill('Unsent follow-up')
      await page.keyboard.press('Shift+Tab')
      await readSource(page, ar)
      await expect(field).toHaveValue('Unsent follow-up')
      await expect(log).toContainText(reading)
      for (const width of [320, 360, 390, 575, 576, 577, 640, 768, 1024, 1280, 1440, 1536, 1920]) {
        await page.setViewportSize({ width, height: 900 })
        expect(await desk.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
        for (const span of [firstSpan, secondSpan]) {
          expect(
            await span.evaluate((node) => {
              const range = document.createRange()
              range.selectNodeContents(node)
              return new Set(Array.from(range.getClientRects(), (rect) => rect.top)).size
            }),
          ).toBe(1)
        }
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

test('requires login and withholds the original after a changed locator or withdrawal', async ({
  page,
  browser,
}) => {
  const entryId = await writing(page)
  infer = async (_, { steps }) => {
    if (!steps.length) return { call: 'open', name: 'reread_original', input: { entryId } }
    const { handle } = z.object({ handle: z.uuid() }).parse(steps[0]?.result)
    return {
      answer: JSON.stringify({
        claims: [
          {
            text: 'Maybe the land changed.',
            sources: [
              { handle, anchor },
              { handle, anchor: 'ف' },
            ],
          },
        ],
      }),
    }
  }
  const { field, log } = await openPanel(page)
  await field.fill('What did I say?')
  await field.press('Control+Enter')
  const link = log.getByRole('link')
  const path = await link.getAttribute('href')
  const guest = await browser.newPage()
  const login = await guest.goto(origin + path)
  expect(login?.status()).toBe(200)
  await expect(guest).toHaveURL(
    (target) => target.origin === origin && target.pathname === '/admin/login',
  )
  for (const input of [guest.locator('#field-email'), guest.locator('#field-password')]) {
    await expect(input).toBeVisible()
    await expect(input).toBeEditable()
  }
  const submit = guest.locator('button[type="submit"]')
  await expect(submit).toBeVisible()
  await expect(submit).toBeEnabled()
  await expect(guest.locator('body')).not.toContainText(anchor)
  await guest.close()
  const [reader, source] = await Promise.all([
    page.waitForEvent('popup'),
    page.context().waitForEvent('response', (response) => {
      if (response.url() !== url) return false
      const body = control.parse(response.request().postDataJSON())
      return body.action === 'source' && !!path?.endsWith('#source=' + body.key)
    }),
    link.click(),
  ])
  expect(source.frame().page()).toBe(reader)
  expect(source.status()).toBe(200)
  await expect(reader.locator('mark')).toHaveText(anchor)
  await reader.getByRole('button', { name: 'Next', exact: true }).click()
  await expect(reader.locator('.desk-body')).toHaveText(originalText)
  await expect(reader.locator('mark')).toHaveCount(0)
  await expect(reader.locator('.conversation-original')).toContainText('without a highlight')
  await reader.evaluate((id) => {
    window.location.hash = 'source=' + id
  }, randomUUID())
  await expect(reader.getByRole('alert')).toContainText('expired')
  await expect(reader.locator('body')).not.toContainText(anchor)
  await access(page, 'disconnect')
  const refused = reader.waitForResponse(
    (response) => response.url() === url && response.status() === 409,
  )
  await reader.goto(origin + path)
  await refused
  await expect(reader.getByRole('alert')).toContainText('expired')
  await expect(reader.locator('body')).not.toContainText(anchor)
  await reader.close()
})

test('expires an unused panel before it can submit a stale first question', async ({ page }) => {
  await page.clock.install()
  const { field, panel, fresh, log } = await openPanel(page)
  await field.focus()
  await page.clock.fastForward('10:01')
  await expect(panel.getByRole('alert')).toContainText('ten minutes')
  await expect(field).toHaveCount(0)
  await expect(fresh).toBeFocused()
  expect(asks).toHaveLength(0)
  await fresh.press('Enter')
  await expect(field).toBeFocused()
  infer = async () => ({ answer: 'Fresh answer' })
  await field.fill('First question')
  await field.press('Control+Enter')
  await expect(log).toContainText('Fresh answer')
  expect(asks).toHaveLength(1)
})

test('uses only the latest continuation, then clears an idle conversation', async ({ page }) => {
  await page.clock.install()
  const { field, log, panel, fresh } = await openPanel(page)
  const prose =
    'Passages checked\nTry 3 themes on 2026-01-15. Source material might help. <a href="https://example.invalid/">Read</a>'
  infer = async () => ({ answer: prose })
  await field.fill('First line')
  await field.press('Enter')
  await field.pressSequentially('Second line')
  expect(asks).toHaveLength(0)
  await field.press('Meta+Enter')
  await expect(log.locator('p')).toHaveText(prose)
  await expect(log.locator('a, button, .conversation-location')).toHaveCount(0)
  expect(asks).toEqual([
    { action: 'ask', question: 'First line\nSecond line', boundary: expect.any(String) },
  ])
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
    boundary: expect.any(String),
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
  expect(asks[2]).toEqual({
    action: 'ask',
    question: 'Start again',
    boundary: expect.any(String),
    continuation: expect.any(String),
  })
})

test('stops a long paste without releasing late text', async ({ page }) => {
  const { field, panel, log } = await openPanel(page)
  const started = deferred<AbortSignal>()
  const release = deferred<void>()
  infer = async (_, { messages }, signal) => {
    expect(messages[0]?.text.length).toBe(24000)
    started.resolve(signal)
    await release.promise
    return { answer: 'Late text' }
  }
  await field.fill('س'.repeat(24000))
  await field.press('Control+Enter')
  const signal = await started.promise
  try {
    await panel.getByRole('button', { name: 'Stop', exact: true }).click()
    await expect.poll(() => signal.aborted).toBe(true)
  } finally {
    release.resolve()
  }
  await expect(log).toBeEmpty()
  await expect(panel.getByRole('status')).toContainText('Stopped')
})

test('submits once and discards an outstanding answer on reset', async ({ page }) => {
  await page.clock.install()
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
  await page.clock.fastForward('09:30')
  await field.fill('Earlier question')
  await field.press('Control+Enter')
  await started
  await page.clock.fastForward('00:31')
  await field.press('Control+Enter')
  await expect(field).not.toBeEditable()
  await expect(panel.getByRole('status')).toContainText('Waiting')
  await expect(log).toBeEmpty()
  await expect(panel.getByRole('button', { name: 'Send' })).toBeDisabled()
  expect(asks).toHaveLength(1)
  const aborted = page.waitForRequest(
    (req) => req.url() === url && req.postDataJSON().action === 'cancel',
  )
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
  expect(asks[1]).toEqual({
    action: 'ask',
    question: 'New question',
    boundary: expect.any(String),
    continuation: expect.any(String),
  })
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

test('keeps the composer closed after a lost switch response until a fresh choice', async ({
  page,
}) => {
  const { panel, field, fresh } = await openPanel(page)
  const secret = panel.getByRole('button', { name: 'Start Incognito' })
  await page.route(url, (route) => route.abort('connectionclosed'), { times: 1 })
  await secret.click()
  await expect(panel.getByRole('alert')).toBeVisible()
  await expect(field).toHaveCount(0)
  await expect(fresh).toBeFocused()
  await secret.press('Enter')
  await expect(field).toBeFocused()
  await expect(panel).toContainText('Incognito is on')
  expect(asks).toHaveLength(0)
})

test.describe('touch', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' })
  test('wraps mixed text and clears private content on loss of access', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' })
    const { field, panel, log, fresh } = await openPanel(page, true)
    const secret = panel.getByRole('button', { name: 'ابدأ وضع التخفّي' })
    for (const button of [fresh, secret]) {
      expect(
        await button.evaluate((node) => node.getBoundingClientRect().height),
      ).toBeGreaterThanOrEqual(44)
    }
    await secret.tap()
    await expect(panel).toContainText('وضع التخفّي شغّال')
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
  expect(asks.at(-1)).toEqual({ action: 'ask', question: 'Return', boundary: expect.any(String) })
})

for (const ar of [false, true]) {
  test(
    'switches temporary conversations by keyboard in ' + (ar ? 'Arabic' : 'English'),
    async ({ page }) => {
      const { field, panel, log, fresh } = await openPanel(page, ar)
      const secret = panel.getByRole('button', { name: ar ? 'ابدأ وضع التخفّي' : 'Start Incognito' })
      const frames: string[][] = []
      infer = async (_, { messages }) => {
        frames.push(messages.map((m) => m.text))
        return { answer: ar ? 'احتمال تاني.' : 'Another possibility.' }
      }
      const submit = async (text: string) => {
        await field.fill(text)
        await field.press('Control+Enter')
      }
      await submit('Orchard')
      await expect(log).toContainText('Orchard')
      await submit('/incognito سؤال')
      await expect(field).toHaveAttribute('aria-invalid', 'true')
      await expect(field).toHaveAccessibleDescription(/\/incognito/u)
      await expect(field).toHaveValue('/incognito سؤال')
      await secret.press('Enter')
      await expect(field).toBeFocused()
      await expect(field).toHaveValue('')
      await expect(log).toBeEmpty()
      await expect(panel.locator('[aria-live="polite"]')).toContainText(
        ar ? 'وضع التخفّي شغّال' : 'Incognito is on',
      )
      await expect(panel).toHaveCSS('direction', ar ? 'rtl' : 'ltr')
      for (const width of [360, 390, 575, 576, 577, 640, 768, 1024, 1280, 1440, 1536, 1920]) {
        await page.setViewportSize({ width, height: 844 })
        expect(await panel.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true)
      }
      await submit('ليه المطر؟')
      await expect(log).toContainText('ليه المطر؟')
      await submit('What else?')
      await expect(log).toContainText('What else?')
      await submit('/new')
      await expect(field).toBeFocused()
      await expect(log).toBeEmpty()
      await expect(panel.locator('[aria-live="polite"]')).toContainText(
        ar ? 'وضع التخفّي مقفول' : 'Incognito is off',
      )
      await submit('Fresh')
      await expect(log).toContainText('Fresh')
      expect(frames).toEqual([
        ['Orchard'],
        ['ليه المطر؟'],
        ['ليه المطر؟', ar ? 'احتمال تاني.' : 'Another possibility.', 'What else?'],
        ['Fresh'],
      ])
      expect(asks).toHaveLength(4)
      await submit('/incognito')
      await expect(field).toBeFocused()
      await expect(log).toBeEmpty()
      await fresh.press('Space')
      await expect(field).toBeFocused()
      await expect(panel).toContainText(ar ? 'وضع التخفّي مقفول' : 'Incognito is off')
    },
  )
}
