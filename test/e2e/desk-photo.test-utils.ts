import { expect, type Page } from '@playwright/test'
import { browsePath } from '../../src/modules/archive/model/browse.js'

async function upload(page: Page, action: 'paste' | 'drop', filename: string) {
  const editor = page.locator('.entry-body .ContentEditable__root')
  const para = editor.locator('p').first()
  await para.click()
  await page.keyboard.press('End')
  await para.evaluate(
    (element, { filename, action }) => {
      const canvas = document.createElement('canvas')
      const ctx = canvas.getContext('2d')!
      ctx.fillStyle = action === 'paste' ? 'teal' : 'purple'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      const bytes = Uint8Array.from(atob(canvas.toDataURL().split(',')[1]!), (c) => c.charCodeAt(0))
      const data = new DataTransfer()
      data.items.add(new File([bytes], filename, { type: 'image/png' }))
      const { x, y } = element.getBoundingClientRect()
      const event = { bubbles: true, cancelable: true }
      element.dispatchEvent(
        action === 'paste'
          ? new ClipboardEvent('paste', { ...event, clipboardData: data })
          : new DragEvent('drop', { ...event, dataTransfer: data, clientX: x + 4, clientY: y + 4 }),
      )
    },
    { filename, action },
  )
  const drawer = page.locator('.bulk-upload--file-manager')
  await expect(drawer.getByText(filename).first()).toBeVisible()
  await drawer.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(editor.locator('img[src*="' + filename + '"]').first()).toBeAttached()
  await page.locator('#action-save').click()
  await expect(page.getByText(/updated successfully/i)).toBeVisible()
}

export async function diaryReveal(page: Page, id: number, title: string, tag: string) {
  const lead = page.locator('.desk-lead').filter({ hasText: title })
  const origin = new URL(page.url()).origin
  await expect(lead).toBeVisible()
  await expect(lead.locator('img')).toHaveCount(0)
  const pasted = tag + '-paste.png'
  const dropped = tag + '-drop.png'
  for (const action of ['paste', 'drop'] as const) {
    const edit = await page.context().newPage()
    await edit.goto(origin + '/admin/collections/entries/' + id + '?locale=en')
    await expect(edit.locator('#field-title')).toHaveValue(title)
    const filename = action === 'paste' ? pasted : dropped
    await upload(edit, action, filename)
    await edit.close()
    await page.bringToFront()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expect(lead.locator('img')).toHaveAttribute('src', '/api/private-media/file/' + filename)
  }
  await lead.hover()
  await expect(lead.locator('img')).toBeVisible()
  await lead.locator('img').evaluate((img: HTMLImageElement) => img.decode())
  await lead.getByRole('button').click()
  await page.getByText('Images in this entry', { exact: true }).click()
  await page
    .getByRole('button', { name: /Use as row preview/ })
    .last()
    .click()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(lead.locator('img')).toHaveAttribute('src', '/api/private-media/file/' + pasted)
  await page.getByRole('button', { name: 'Diary only', exact: true }).click()
  const row = page.locator('.pub-reveal-row').filter({ hasText: title })
  const image = row.locator('img')
  await expect(image).toHaveAttribute('src', '/api/private-media/file/' + pasted)
  await row.hover()
  await expect(image).toBeVisible()
  await image.evaluate((img: HTMLImageElement) => img.decode())
  await expect(image).toHaveCSS('object-fit', 'cover')
  await page.mouse.move(0, 0)
  await expect(image).toBeHidden()
  await row.focus()
  await expect(image).toBeVisible()
  await row.press('Tab')
  await expect(image).toBeHidden()
  await row.click()
  const heading = page.locator('.desk-reading h1')
  await expect(heading).toHaveText(title)
  await page.getByRole('button', { name: 'Pin to desk', exact: true }).click()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await expect(row).toBeFocused()
  await expect(image).toHaveAttribute('src', '/api/private-media/file/' + pasted)

  await row.hover()
  await page.mouse.down()
  const refreshed = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && response.url() === origin + '/api' + browsePath,
  )
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  expect((await refreshed).ok()).toBe(true)
  await expect(page.getByRole('button', { name: 'Search', exact: true })).toBeEnabled()
  await page.mouse.up()
  await expect(heading).toHaveText(title)
  await expect(page.getByRole('button', { name: 'Pinned to desk', exact: true })).toBeDisabled()
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await page
    .getByRole('navigation', { name: 'Workspace' })
    .getByRole('button', { name: 'Home', exact: true })
    .click()
  await page.mouse.move(0, 0)
  const pinned = lead.locator('img')
  await expect(pinned).toHaveAttribute('src', '/api/private-media/file/' + pasted)
  await expect(pinned).toHaveAttribute('loading', 'eager')
  const staticCover = async () => {
    await expect(pinned).toBeVisible()
    await expect(pinned).toHaveCSS('scale', '1')
    await expect(pinned).toHaveCSS('transition-duration', '0s')
    await expect(lead.locator('.pub-reveal-cover')).toHaveCSS('opacity', '1')
    await expect(lead.locator('.pub-reveal-cover')).toHaveCSS('transition-duration', '0s')
  }
  await staticCover()
  await lead.hover()
  await staticCover()
  await page.mouse.move(0, 0)
  await staticCover()
  await lead.getByRole('button').focus()
  await staticCover()
}
