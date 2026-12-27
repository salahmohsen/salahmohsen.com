import type { WideEvent } from 'evlog'
import { onTestFinished } from 'vitest'
import {
  configureEvlog,
  createEvlogRequestHandler,
  type EvlogRecordingOptions,
} from '@/core/server/evlog'

export function recording() {
  const events: WideEvent[] = []
  const options: EvlogRecordingOptions = {
    silent: true,
    drain: ({ event }) => {
      events.push(event)
    },
  }
  onTestFinished(() => configureEvlog())
  return { events, options }
}

export function captureEvents() {
  const { events, options } = recording()
  configureEvlog(options)
  return events
}

export function captureRequests() {
  const { events, options } = recording()
  return { events, handle: createEvlogRequestHandler(options) }
}
