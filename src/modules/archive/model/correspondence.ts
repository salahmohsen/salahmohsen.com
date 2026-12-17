import { normalizeEntryText } from './entry-text'
import { relationId } from './entry-links'

type Message = Record<string, unknown> | null

const cairo = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Africa/Cairo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})

const asDate = (value: unknown) => {
  if (typeof value !== 'string' && !(value instanceof Date)) return undefined
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date
}

/** `YYYY-MM-DD` of an instant on the Cairo wall clock, or `undefined` when it is not a date. */
export const cairoDay = (value: unknown) => {
  const date = asDate(value)
  if (!date) return undefined
  const part = Object.fromEntries(cairo.formatToParts(date).map(({ type, value }) => [type, value]))
  return `${part.year}-${part.month}-${part.day}`
}

const calendarDay = (value: unknown) => asDate(value)?.toISOString().slice(0, 10)

/** How `bodyText` and the Admin row label name the archive owner, who sends every outbound message. */
export const OWNER_LABEL = 'Owner'

/** Distinct ids of the `from` people of inbound rows, as given. */
export const inboundSenderIds = (rows: unknown[]) => {
  const ids = new Map<string, number | string>()
  for (const row of rows as Message[]) {
    const id = row?.direction === 'inbound' ? relationId(row.from) : undefined
    if (id !== undefined) ids.set(String(id), id)
  }
  return [...ids.values()]
}

/** The scalar `from` id to store: the row's person when it is inbound and `personNames` has them, otherwise `null`. */
export const storedSender = (row: Message, personNames: ReadonlyMap<string, string>) => {
  const id = row?.direction === 'inbound' ? relationId(row.from) : undefined
  return id !== undefined && personNames.has(String(id)) ? id : null
}

/** People refs of the messages' senders, deduplicated, in message order. */
export const senderSubjects = (messages: Message[]) => {
  const found = new Map<string, { relationTo: 'people'; value: number | string }>()
  for (const message of messages) {
    const id = relationId(message?.from)
    if (id !== undefined && !found.has(String(id))) {
      found.set(String(id), { relationTo: 'people', value: id })
    }
  }
  return [...found.values()]
}

const senderLabel = (message: Message, personNames: ReadonlyMap<string, string>) => {
  if (message?.direction === 'outbound') return OWNER_LABEL
  const id = message?.direction === 'inbound' ? relationId(message.from) : undefined
  const name = (id === undefined ? undefined : personNames.get(String(id)))?.trim() ?? ''
  return name === '' ? 'unknown' : name
}

/**
 * Canonical plain text of a thread: one `[day | direction | sender]` line per message, then its text, messages separated by a blank line.
 * `personNames` maps `String(person id)` to `People.name`. Total: any input yields a string.
 */
export const compileCorrespondenceText = (
  messages: unknown,
  occurredAt: unknown,
  personNames: ReadonlyMap<string, string>,
) =>
  normalizeEntryText(
    (Array.isArray(messages) ? (messages as Message[]) : [])
      .map((message) => {
        const day = cairoDay(message?.sentAt) ?? calendarDay(occurredAt) ?? 'undated'
        const direction =
          typeof message?.direction === 'string' && message.direction
            ? message.direction
            : 'unknown'
        const body = typeof message?.body === 'string' ? normalizeEntryText(message.body) : ''
        return `[${day} | ${direction} | ${senderLabel(message, personNames)}]\n${body}`
      })
      .join('\n\n'),
  )
