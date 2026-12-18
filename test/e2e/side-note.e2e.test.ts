import { randomUUID } from 'node:crypto'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { getPayload } from 'payload'
import config from '../../src/payload.config.js'
import { cleanupTestUser, seedTestUser } from './seed-user.test-utils'

const origin = 'http://localhost:3000'
const tag = randomUUID()
const user = { email: 'note-' + tag + '@example.org', password: randomUUID() }
const quickNote = 'Separate EN ' + tag
const nativeNote = 'ملاحظة منفصلة ' + tag
const nativeTitle = 'Native ' + tag

test.use({ launchOptions: { args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost'] } })
test.beforeAll(async () => {
  await seedTestUser(user)
})
test.beforeEach(async ({ page }) => {
  const response = await page.request.post(origin + '/api/users/login', { data: user })
  expect(response.status()).toBe(200)
})
test.afterAll(async () => {
  const payload = await getPayload({ config })
  await payload.delete({
    collection: 'entries',
    overrideAccess: true,
    where: {
      or: [{ bodyText: { in: [quickNote, nativeNote] } }, { title: { equals: nativeTitle } }],
    },
    trash: true,
  })
  await cleanupTestUser(user)
})

const savedEntries = async (body: string) => {
  const payload = await getPayload({ config })
  const { docs } = await payload.find({
    collection: 'entries',
    overrideAccess: true,
    depth: 0,
    where: { or: [{ bodyText: { equals: body } }, { title: { equals: nativeTitle } }] },
  })
  return docs
}

const textareaPosition = (field: Locator) =>
  field.evaluate((node: HTMLTextAreaElement) => ({
    start: node.selectionStart,
    end: node.selectionEnd,
    direction: node.selectionDirection,
    scroll: node.scrollTop,
  }))

const failSave = async (page: Page, save: Locator) => {
  await page.context().setOffline(true)
  try {
    await save.click()
    await expect(page.getByRole('dialog').getByRole('alert')).toBeVisible()
  } finally {
    await page.context().setOffline(false)
  }
}

test('quick capture keeps a backward selection and a scrolled draft through note failure and resume', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(origin + '/admin?locale=en')
  const form = page.locator('#archive-capture')
  const draft = form.getByRole('textbox', { name: 'Write', exact: true })
  const original = 'Test سطر\n'.repeat(80)
  await draft.fill(original)
  await draft.evaluate((node: HTMLTextAreaElement) => {
    node.setSelectionRange(90, 112, 'backward')
    node.scrollTop = 150
  })
  const position = await textareaPosition(draft)
  expect(position.scroll).toBeGreaterThan(0)
  await form.getByRole('button', { name: 'Separate note' }).click()
  const dialog = page.getByRole('dialog')
  const note = dialog.getByRole('textbox')
  const save = dialog.getByRole('button', { name: 'Save note and return' })
  await expect(note).toBeFocused()
  await expect(save).toBeDisabled()
  await note.fill(quickNote)
  await failSave(page, save)
  await expect(note).toHaveValue(quickNote)
  await page.keyboard.press('Escape')
  await expect(draft).toBeFocused()
  await expect(draft).toHaveValue(original)
  expect(await textareaPosition(draft)).toEqual(position)
  await form.getByRole('button', { name: 'Resume note' }).press('Enter')
  await expect(note).toHaveValue(quickNote)
  await save.click()
  await expect(draft).toBeFocused()
  await expect(draft).toHaveValue(original)
  expect(await textareaPosition(draft)).toEqual(position)
  await expect(form.getByRole('status')).toHaveText('Note saved')
  expect(await savedEntries(quickNote)).toMatchObject([
    { bodyText: quickNote, kind: 'note', language: 'en' },
  ])
})

const selection = (editor: Locator) =>
  editor.evaluate((element) => {
    const range = window.getSelection()
    return {
      text: range?.toString(),
      anchor: range?.anchorOffset,
      focus: range?.focusOffset,
      top: element.getBoundingClientRect().top,
    }
  })

test('Arabic note returns to the native selection and leaves record Save independent', async ({
  page,
}) => {
  await page.goto(origin + '/admin/collections/entries/create?locale=ar')
  await page.locator('#field-title').fill(nativeTitle)
  await page.locator('#field-kind').click()
  await page.getByRole('option', { name: 'diary' }).click()
  const field = page.locator('.entry-body')
  const editor = field.locator('.ContentEditable__root')
  await editor.click()
  const original = 'Test 0123456789 '.repeat(160) + 'final'
  await page.keyboard.insertText(original)
  for (let i = 0; i < 5; i++) await page.keyboard.press('Shift+ArrowLeft')
  await field.getByRole('button', { name: 'ملاحظة منفصلة' }).hover()
  const position = await selection(editor)
  expect(position.text).toBe('final')
  await field.getByRole('button', { name: 'ملاحظة منفصلة' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog).toHaveAttribute('dir', 'rtl')
  const note = dialog.getByRole('textbox')
  await note.fill(nativeNote)
  await note.press('ControlOrMeta+s')
  const save = dialog.getByRole('button', { name: 'احفظ الملاحظة وارجع' })
  await failSave(page, save)
  await expect(note).toHaveValue(nativeNote)
  await dialog.getByRole('button', { name: 'إلغاء' }).click()
  await expect(editor).toBeFocused()
  expect(await selection(editor)).toEqual(position)
  expect(await savedEntries(nativeNote)).toHaveLength(0)
  await field.getByRole('button', { name: 'كمّل الملاحظة' }).click()
  await expect(note).toHaveValue(nativeNote)
  await save.click()
  await expect(editor).toBeFocused()
  expect(await selection(editor)).toEqual(position)
  await expect(editor).toHaveText(original)
  expect(await savedEntries(nativeNote)).toMatchObject([
    { bodyText: nativeNote, kind: 'note', language: 'ar-eg' },
  ])
  await page.keyboard.insertText('changed')
  await field.getByRole('button', { name: 'ملاحظة منفصلة' }).hover()
  const caret = await selection(editor)
  expect(caret.text).toBe('')
  await field.getByRole('button', { name: 'ملاحظة منفصلة' }).click()
  await expect(note).toHaveValue('')
  await page.keyboard.press('Escape')
  await expect(editor).toBeFocused()
  expect(await selection(editor)).toEqual(caret)
  await page.locator('#action-save').click()
  await expect(page).toHaveURL(/\/entries\/\d+/)
  expect(await savedEntries(nativeNote)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        title: nativeTitle,
        bodyText: original.slice(0, -5) + 'changed',
        kind: 'diary',
      }),
      expect.objectContaining({ bodyText: nativeNote, kind: 'note' }),
    ]),
  )
})
