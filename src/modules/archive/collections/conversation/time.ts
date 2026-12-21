import { cairoDay } from '../../model/correspondence'

const zone = 'Africa/Cairo'
const clock = new Intl.DateTimeFormat('en-US', {
  timeZone: zone,
  hourCycle: 'h23',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  timeZoneName: 'longOffset',
})

export function turnTime(start: number) {
  const instant = new Date(start)
  return `Server time for this turn: ${instant.toISOString()} UTC, ${cairoDay(instant)} ${clock.format(instant)} in ${zone}.`
}

type Dates = { writtenAt: string | null; occurredAt: string | null; datePrecision: string | null }

function contextDate({ occurredAt, datePrecision }: Dates) {
  if (!occurredAt || !datePrecision) return null
  switch (datePrecision) {
    case 'exact':
      return occurredAt.slice(0, 10)
    case 'month':
      return occurredAt.slice(0, 7)
    case 'year':
    case 'circa':
      return occurredAt.slice(0, 4)
    default:
      return null
  }
}

export const sourceDates = (row: Dates) => ({
  writtenAt: cairoDay(row.writtenAt) ?? null,
  occurredAt: contextDate(row),
  datePrecision: row.datePrecision,
})
