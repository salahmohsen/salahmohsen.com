export const calendarPath = '/archive/calendar'

export type CalendarView = {
  from: string
  until: string
  received: number
  cancelled: number
  plans: {
    id: string
    status: 'confirmed' | 'tentative'
    start: string
    end: string
  }[]
}

export type CalendarStatus =
  | { state: 'unconfigured' | 'off' | 'blocked' }
  | { state: 'allowed'; fingerprint: string; key?: string; view?: CalendarView }
