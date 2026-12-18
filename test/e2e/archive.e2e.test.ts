import { randomUUID } from 'node:crypto'
import { expect, test, type Page } from '@playwright/test'
import { getPayload } from 'payload'

import config from '../../src/payload.config.js'
import { plainTextToLexical } from '../../src/modules/archive/model/entry-text.js'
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

const threadTitle = 'عنوان e2e Thread'
const linkedTitle = 'عنوان e2e Linked'
const uploadTitle = 'e2e Private uploads'
const uploadNames = {
  paste: `paste-${randomUUID()}.txt`,
  drop: `drop-${randomUUID()}.txt`,
}
const clipboardNames = {
  html: `html-${randomUUID()}.txt`,
  lexical: `lexical-${randomUUID()}.txt`,
}
const labelTitle = 'عنوان e2e Label'
const personName = 'e2e Sender'
const outboundBody = 'outbound body e2e'
const inboundBody = 'inbound body e2e'

const groups = {
  Brain: [
    'Entries',
    'Sources',
    'Encounters',
    'Inquiries',
    'Projects',
    'People',
    'Life Events',
    'Life Profile',
  ],
  Engine: ['Claims', 'Evidence', 'Connections', 'Creative Seeds'],
} as const

test.describe('Archive admin', () => {
  let page: Page
  let personId = 0
  const problems: string[] = []
  const peopleFailures: string[] = []

  test.beforeAll(async ({ browser }) => {
    await seedTestUser(archiveUser)
    page = await (await browser.newContext()).newPage()
    page.on('console', (message) => {
      if (message.type() === 'error')
        problems.push(`console: ${message.location().url} ${message.text()}`)
    })
    page.on('pageerror', (error) => problems.push(`pageerror: ${error.message}`))
    page.on('response', (response) => {
      if (response.url().includes('/api/people/') && response.status() >= 400) {
        peopleFailures.push(`${response.status()} ${response.url()}`)
      }
    })
    await login({ page, user: archiveUser })
    const payload = await getPayload({ config })
    personId = (
      await payload.create({
        collection: 'people',
        data: { name: personName },
        overrideAccess: true,
      })
    ).id
  })

  test.afterAll(async () => {
    const payload = await getPayload({ config })
    await payload.delete({
      collection: 'entries',
      where: { title: { in: [entryTitle, threadTitle, linkedTitle, labelTitle, uploadTitle] } },
      overrideAccess: true,
      trash: true,
    })
    await payload.delete({
      collection: 'people',
      where: { id: { equals: personId } },
      overrideAccess: true,
    })
    await payload.delete({
      collection: 'private-media',
      where: {
        filename: { in: [...Object.values(uploadNames), ...Object.values(clipboardNames)] },
      },
      overrideAccess: true,
    })
    await cleanupTestUser(archiveUser)
  })

  test('keeps review behind a deliberate action and the Brain and Engine groups', async () => {
    await page.goto(`${origin}/admin`)

    const desk = page.locator('.archive-desk')
    await expect(desk.getByRole('heading', { name: 'Quick capture' })).toBeVisible()
    await expect(desk.getByText('Entries Needing Review')).toHaveCount(0)
    await desk.getByRole('button', { name: 'Review', exact: true }).click()
    for (const title of ['Entries Needing Review', 'Proposed Life Events', 'Creative seeds']) {
      await expect(desk.getByText(title, { exact: true })).toBeVisible()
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
    const padding = await editor.evaluate((element) => {
      const style = getComputedStyle(element)
      return ['Left', 'Right', 'Top', 'Bottom'].map((side) =>
        parseFloat(style[`padding${side}` as 'paddingLeft']),
      )
    })
    expect(padding[0]).toBeGreaterThanOrEqual(20)
    expect(padding[1]).toBeGreaterThanOrEqual(20)
    expect(padding[2]).toBeGreaterThanOrEqual(18)
    expect(padding[3]).toBeGreaterThanOrEqual(18)
    const offsets = await field.evaluate((root) => {
      const rootBox = root.querySelector('.ContentEditable__root')!.getBoundingClientRect()
      const holder = root.querySelector('.LexicalEditorTheme__placeholder')!.getBoundingClientRect()
      return { left: holder.left - rootBox.left, top: holder.top - rootBox.top }
    })
    expect(Math.abs(offsets.left - padding[0]!)).toBeLessThanOrEqual(2)
    expect(Math.abs(offsets.top - padding[2]!)).toBeLessThanOrEqual(2)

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
    for (const tag of ['p', 'blockquote']) {
      expect(
        await editor
          .locator(tag)
          .first()
          .evaluate((element) => getComputedStyle(element).unicodeBidi),
      ).toBe('plaintext')
    }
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
    const editor = page.locator('.entry-body .ContentEditable__root')
    await editor.waitFor({ state: 'visible' })
    await expect(editor).toContainText(arabicQuote)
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

  test('keeps the order and sidebar fields of an entry', async () => {
    await page.goto(`${origin}/admin/collections/entries/create`)

    for (const id of ['#field-occurredAt', '#field-datePrecision']) {
      await expect(
        page
          .locator('.collection-edit__sidebar-wrap, .document-fields__sidebar-fields')
          .locator(id),
      ).toHaveCount(1)
      await expect(page.locator('.tabs-field__tab').locator(id)).toHaveCount(0)
    }
  })

  test('writes a thread whose inbound messages name their sender', async () => {
    await page.goto(`${origin}/admin/collections/entries/create`)
    await page.locator('#field-title').fill(threadTitle)
    await page.locator('#field-kind').click()
    await page.getByRole('option', { name: 'correspondence' }).click()
    await expect(page.locator('.entry-body')).toHaveCount(0)

    const toggle = (row: number) =>
      page
        .locator('.array-field')
        .getByRole('button', { name: /Toggle block/ })
        .nth(row)
    const direction = (row: number) =>
      page.locator(`#field-correspondence__messages__${row}__direction`)
    const from = (row: number) => page.locator(`#field-correspondence__messages__${row}__from`)
    const open = async (row: number) => {
      await toggle(row).click()
      await expect(direction(row)).toBeVisible()
    }
    const add = async (row: number) => {
      await page.getByRole('button', { name: 'Add Message' }).click()
      await expect(toggle(row)).toHaveAccessibleName(/New message/)
      if ((await toggle(row).getAttribute('aria-expanded')) === 'false') await open(row)
      await expect(direction(row)).toBeVisible()
    }
    const choose = async (row: number, value: string) => {
      await direction(row).click()
      await page.getByRole('option', { name: value, exact: true }).click()
    }
    const pick = async (row: number) => {
      await from(row).click()
      await page.getByRole('option', { name: personName }).click()
    }

    await add(0)
    await choose(0, 'outbound')
    await expect(from(0)).toHaveCount(0)
    await page.locator('#field-correspondence__messages__0__body').fill(outboundBody)
    await toggle(0).click()
    await expect(toggle(0)).toHaveAccessibleName(/outbound · Owner/)

    await add(1)
    await choose(1, 'inbound')
    await expect(from(1)).toBeVisible()
    await page.locator('#field-correspondence__messages__1__body').fill(inboundBody)
    const validation = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/api/entries',
    )
    await page.locator('#action-save').click()
    const rejected = await validation
    expect(rejected.status()).toBe(400)
    await expect(page.getByText('This field is required.').first()).toBeVisible()
    await expect(page).toHaveURL(/\/entries\/create/)
    expect(problems).toEqual([
      `console: ${rejected.url()} Failed to load resource: the server responded with a status of 400 ()`,
    ])
    problems.shift()

    await pick(1)
    await toggle(1).click()
    await expect(toggle(1)).toHaveAccessibleName(new RegExp(`inbound · ${personName}`))
    await open(1)
    await choose(1, 'outbound')
    await expect(from(1)).toHaveCount(0)
    await toggle(1).click()
    await expect(toggle(1)).toHaveAccessibleName(/outbound · Owner/)
    await open(1)
    await choose(1, 'inbound')
    await pick(1)

    const bidi = await page
      .locator('#field-correspondence__messages__1__body')
      .evaluate((element) => getComputedStyle(element).unicodeBidi)
    expect(bidi).toBe('plaintext')
    await page.locator('#action-save').click()
    await expect(page).toHaveURL(/\/admin\/collections\/entries\/\d+/)

    const payload = await getPayload({ config })
    const saved = await payload.find({
      collection: 'entries',
      where: { title: { equals: threadTitle } },
      overrideAccess: true,
      depth: 0,
    })
    expect(saved.docs[0]?.bodyText).toBe(
      `[undated | outbound | Owner]\n${outboundBody}\n\n[undated | inbound | ${personName}]\n${inboundBody}`,
    )
    expect(saved.docs[0]?.subjects).toEqual([{ relationTo: 'people', value: personId }])
    expect(peopleFailures).toEqual([])
    expect(problems).toEqual([])
  })

  test('labels a stored message with its day, direction and sender', async () => {
    const payload = await getPayload({ config })
    const thread = await payload.create({
      collection: 'entries',
      data: {
        title: labelTitle,
        kind: 'correspondence',
        correspondence: {
          messages: [
            {
              direction: 'inbound',
              from: personId,
              sentAt: '2024-07-02T10:00:00.000Z',
              body: inboundBody,
            },
          ],
        },
      },
      overrideAccess: true,
    })
    const threadId = thread.id

    await page.goto(`${origin}/admin/collections/entries/${threadId}`)

    await expect(page.getByText(`2024-07-02 · inbound · ${personName}`)).toBeVisible()
    expect(peopleFailures).toEqual([])
    expect(problems).toEqual([])
  })

  for (const format of ['html', 'lexical'] as const) {
    test(`pastes ${format} with private uploads and surrounding text without loading public media`, async () => {
      const payload = await getPayload({ config })
      const data = Buffer.from('Synthetic attachment')
      const file = await payload.create({
        collection: 'private-media',
        data: {},
        file: { data, name: clipboardNames[format], mimetype: 'text/plain', size: data.length },
        overrideAccess: true,
      })
      await page.goto(`${origin}/admin/collections/entries/create`)
      await page.locator('#field-title').fill(uploadTitle)
      await page.locator('#field-kind').click()
      await page.getByRole('option', { name: 'diary' }).click()
      const editor = page.locator('.entry-body .ContentEditable__root')
      await editor.click()
      const requests: string[] = []
      const record = (request: { url: () => string }) =>
        requests.push(new URL(request.url()).pathname)
      page.on('request', record)
      try {
        const [before, between, after] = plainTextToLexical('Before\nBetween\nAfter').root.children
        const upload = (relationTo: string) => ({
          type: 'upload',
          version: 1,
          fields: {},
          format: '',
          value: file.id,
          relationTo,
        })
        const nodes = [before, upload('media'), between, upload('private-media'), after]
        await editor.evaluate(
          (element, { id, format, nodes }) => {
            const clipboardData = new DataTransfer()
            const image = (slug: string) =>
              `<img data-lexical-upload-relation-to="${slug}" data-lexical-upload-id="${id}">`
            if (format === 'lexical')
              clipboardData.setData(
                'application/x-lexical-editor',
                JSON.stringify({ namespace: 'lexical', nodes }),
              )
            else
              clipboardData.setData(
                'text/html',
                `<p>Before</p>${image('media')}<p>Between</p>${image('private-media')}<p>After</p>`,
              )
            element.dispatchEvent(
              new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData }),
            )
          },
          { id: file.id, format, nodes },
        )
        await expect(editor).toContainText(file.filename!)
        expect(requests).not.toContain(`/api/media/${file.id}`)
        await expect(editor.locator('[data-lexical-decorator]')).toHaveCount(1)
        await page.locator('#action-save').click()
        await expect(page).toHaveURL(/\/admin\/collections\/entries\/\d+/)
        await page.reload()
        await expect(editor).toContainText(file.filename!)
        await expect(editor.locator('p').filter({ hasText: /Before|Between|After/ })).toHaveText([
          'Before',
          'Between',
          'After',
        ])
        expect(problems).toEqual([])
      } finally {
        page.off('request', record)
      }
    })
  }

  test('pastes and drops files privately and edits the entry after deletion', async () => {
    await page.goto(`${origin}/admin/collections/entries/create`)
    await page.locator('#field-title').fill(uploadTitle)
    await page.locator('#field-kind').click()
    await page.getByRole('option', { name: 'diary' }).click()
    const editor = page.locator('.entry-body .ContentEditable__root')
    await editor.click()
    await page.keyboard.type(englishParagraph)
    for (const action of ['paste', 'drop'] as const) {
      const name = uploadNames[action]
      const paragraph = editor.locator('p').first()
      await paragraph.click()
      await paragraph.evaluate(
        (element, file) => {
          const data = new DataTransfer()
          data.items.add(new File(['synthetic upload'], file.name, { type: 'text/plain' }))
          const { x, y } = element.getBoundingClientRect()
          element.dispatchEvent(
            file.action === 'paste'
              ? new ClipboardEvent('paste', {
                  bubbles: true,
                  cancelable: true,
                  clipboardData: data,
                })
              : new DragEvent('drop', {
                  bubbles: true,
                  cancelable: true,
                  dataTransfer: data,
                  clientX: x + 4,
                  clientY: y + 4,
                }),
          )
        },
        { action, name },
      )
      const drawer = page.locator('.bulk-upload--file-manager')
      await expect(drawer.getByText(name).first()).toBeVisible()
      await drawer.getByRole('button', { name: 'Save', exact: true }).click()
      await expect(editor).toContainText(name)
    }
    await page.locator('#action-save').click()
    await expect(page).toHaveURL(/\/admin\/collections\/entries\/\d+/)
    const payload = await getPayload({ config })
    const files = await payload.find({
      collection: 'private-media',
      where: { filename: { in: Object.values(uploadNames) } },
      overrideAccess: true,
    })
    expect(files.totalDocs).toBe(2)
    const entryUrl = page.url()
    await page.goto(`${origin}/admin/collections/entries`)
    const removed = files.docs.find((file) => file.filename === uploadNames.paste)!
    await payload.delete({ collection: 'private-media', id: removed.id, overrideAccess: true })
    await page.goto(entryUrl)
    await expect(editor).toContainText(englishParagraph)
    await expect(editor).toContainText(uploadNames.drop)
    await expect(editor).not.toContainText(uploadNames.paste)
    await editor.locator('p').first().click()
    await page.keyboard.press('End')
    await page.keyboard.type(' Edited')
    await page.locator('#action-save').click()
    await expect(page.getByText(/updated successfully/i)).toBeVisible()
    await page.reload()
    await expect(editor).toContainText('Edited')
    await expect(editor).toContainText(uploadNames.drop)
    expect(problems).toEqual([])
  })

  test('lists an entry on a person who is linked only in its body', async () => {
    const payload = await getPayload({ config })
    const text = (value: string) => ({
      type: 'text',
      version: 1,
      text: value,
      format: 0,
      style: '',
      mode: 'normal',
      detail: 0,
    })
    const node = (type: string, children: unknown[], extra: Record<string, unknown> = {}) => ({
      type,
      version: 1,
      direction: null,
      format: '',
      indent: 0,
      children,
      ...extra,
    })
    await payload.create({
      collection: 'entries',
      data: {
        title: linkedTitle,
        kind: 'diary',
        body: {
          root: node('root', [
            node('paragraph', [
              node('link', [text('a name')], {
                version: 3,
                fields: {
                  linkType: 'internal',
                  newTab: false,
                  doc: { relationTo: 'people', value: personId },
                },
              }),
            ]),
          ]),
        } as never,
      },
      overrideAccess: true,
    })

    await page.goto(`${origin}/admin/collections/people/${personId}`)

    await expect(page.getByText(linkedTitle, { exact: true })).toBeVisible()
    expect(problems).toEqual([])
  })
})
