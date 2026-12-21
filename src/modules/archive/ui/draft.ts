import { capturePath, captureRequest, type Receipt } from '../model/capture'
import { post } from './requests'
export type Draft = {
  body: string
  language: string
  title: string
  date: string
  writtenAt: string
  kind: string
}

export const emptyDraft = (ar: boolean, kind: 'diary' | 'note') =>
  ({
    body: '',
    language: ar ? 'ar-eg' : 'en',
    title: '',
    date: '',
    writtenAt: 'now',
    kind,
  }) satisfies Draft

export type Destination =
  | { action: 'log' | 'about'; source: number }
  | { action: 'reflect'; encounter: number }

function checkReceipt(receipt: Receipt, field: keyof Receipt, required: boolean) {
  if (required && !receipt[field]) throw new Error(`Missing ${field} receipt`)
}

export async function saveCapture(
  { body, title, date, writtenAt, kind, language }: Draft,
  destination: Destination | null,
) {
  const input = captureRequest.parse({
    ...(destination ?? { action: 'write', kind }),
    date: date || undefined,
    writing: body.trim() ? { body, title, language, writtenAt: writtenAt || null } : undefined,
  })
  const receipt = await post<Receipt>(capturePath, input)
  checkReceipt(receipt, 'entry', Boolean(input.writing))
  checkReceipt(receipt, 'encounter', input.action === 'log')
  return receipt
}

export function rememberPlace(element: HTMLElement, restoreSelection: () => void) {
  const positions: { node: HTMLElement; top: number; left: number }[] = []
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    positions.push({ node, top: node.scrollTop, left: node.scrollLeft })
  }
  return () => {
    if (!element.isConnected) return
    element.focus({ preventScroll: true })
    restoreSelection()
    for (const { node, top, left } of positions) {
      node.scrollTop = top
      node.scrollLeft = left
    }
  }
}
