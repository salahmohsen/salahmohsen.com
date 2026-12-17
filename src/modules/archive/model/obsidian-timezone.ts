const zoneFormat = (timeZone: string) =>
  new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  })

/** Whether `timeZone` names a time zone the runtime knows. */
export const isTimeZone = (timeZone: string) => {
  try {
    zoneFormat(timeZone)
    return true
  } catch {
    return false
  }
}

/** Converts a wall-clock time given as UTC milliseconds to the instant it names in `timeZone`; a time a clock change skips or repeats resolves to one of its two candidates, and milliseconds pass through unchanged. */
export const wallClockToUtc = (wallClock: number, timeZone: string) => {
  const format = zoneFormat(timeZone)
  const offsetAt = (instant: number) => {
    const parts = Object.fromEntries(
      format.formatToParts(new Date(instant)).map(({ type, value }) => [type, Number(value)]),
    )
    const shown = Date.UTC(
      parts.year ?? 0,
      (parts.month ?? 1) - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    )
    return shown - Math.floor(instant / 1000) * 1000
  }
  const first = wallClock - offsetAt(wallClock)
  return wallClock - offsetAt(first)
}
