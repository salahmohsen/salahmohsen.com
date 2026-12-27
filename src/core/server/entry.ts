import type { Register } from '@tanstack/react-router'
import {
  createServerEntry,
  createStartHandler,
  defaultStreamHandler,
  handleStartError,
} from '@tanstack/react-start/server'

import { toSafeStartError, withEvlogRequest } from './evlog'

const startFetch = createStartHandler(defaultStreamHandler)

export default createServerEntry<Register>({
  async fetch(request, opts) {
    try {
      return await withEvlogRequest(request, () => startFetch(request, opts))
    } catch (error) {
      return handleStartError(toSafeStartError(error))
    }
  },
})
