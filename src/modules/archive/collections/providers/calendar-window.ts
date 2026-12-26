import { z } from 'zod'
import type { CalendarView } from '../../model/calendar'
import { digest } from '../knowledge/engine'

export const fingerprint = z.string().regex(/^[a-f0-9]{64}$/u)
const instant = z.iso.datetime({ precision: 3 })
const point = z.union([z.iso.date(), instant])
const identity = { id: fingerprint, instance: fingerprint.optional() }
const event = z.discriminatedUnion('status', [
  z.strictObject({ ...identity, status: z.literal('cancelled'), updated: instant.optional() }),
  z
    .strictObject({
      ...identity,
      status: z.enum(['confirmed', 'tentative']),
      updated: instant,
      start: point,
      end: point,
    })
    .refine(({ start, end }) => start.length === end.length && start < end),
])
export const delivery = z
  .strictObject({
    calendar: fingerprint,
    from: instant,
    until: instant,
    events: z.array(event).max(250),
  })
  .refine(({ from, until }) => Date.parse(until) - Date.parse(from) === 7 * 86400000)

type Delivery = z.infer<typeof delivery>
type Event = Delivery['events'][number]
export type CalendarWindow = Omit<Delivery, 'calendar'> & { received: number; checksum: string }

function regresses(previous: Event, next: Event, from: string) {
  if (!next.updated) return false
  const revision = previous.updated ?? from
  if (next.updated !== revision) return next.updated < revision
  if (next.status === 'cancelled') return false
  return (
    previous.status !== next.status || previous.start !== next.start || previous.end !== next.end
  )
}

function stale(events: Event[], prior: CalendarWindow) {
  const ids = new Map(prior.events.map((item) => [item.id, item]))
  const occurrences = new Map(
    prior.events.filter((item) => item.instance).map((item) => [item.instance, item]),
  )
  return events.some((item) => {
    const previous = ids.get(item.id) ?? occurrences.get(item.instance)
    if (!previous) return false
    if (previous.instance && item.instance && item.instance !== previous.instance) return true
    return regresses(previous, item, prior.from)
  })
}

function uniqueEvents(events: Event[]) {
  const seen = new Map<string, Event>()
  const instances = new Set<string>()
  for (const item of events) {
    const duplicate = seen.get(item.id)
    if (duplicate && digest(duplicate) === digest(item)) continue
    if (duplicate || (item.instance && instances.has(item.instance))) return null
    if (item.instance) instances.add(item.instance)
    seen.set(item.id, item)
  }
  return [...seen.values()].sort((a, b) => a.id.localeCompare(b.id))
}

export function reconcileWindow(input: Delivery, prior?: CalendarWindow) {
  const { from, until } = input
  if (prior && from < prior.from) return prior
  const events = uniqueEvents(input.events)
  if (!events) return null
  const checksum = digest(events)
  if (prior && from === prior.from) return checksum === prior.checksum ? prior : null
  const received = Date.now()
  const age = received - Date.parse(from)
  if (age < -60000 || age > 900000 || (prior && stale(events, prior))) return null
  return { from, until, events, received, checksum }
}

export function calendarView({ from, until, received, events }: CalendarWindow) {
  const plans = events
    .flatMap((item) =>
      item.status === 'cancelled'
        ? []
        : [
            {
              id: item.id,
              status: item.status,
              start: item.start,
              end: item.end,
            },
          ],
    )
    .sort((a, b) => a.start.localeCompare(b.start))
  return {
    from,
    until,
    received,
    plans,
    cancelled: events.length - plans.length,
  } satisfies CalendarView
}
