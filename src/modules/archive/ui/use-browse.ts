'use client'
import { useOptimistic, useState, useTransition } from 'react'
import { browsePath, type Filter, type Shelf } from '../model/browse'
import { post } from './requests'

type BrowseView = { filter: Filter; shelf?: Shelf; failed?: boolean }

export function browseResults(update: (view: BrowseView) => void) {
  let latest = 0
  return async (filter: Filter, response: Promise<Shelf>) => {
    const request = ++latest
    let result: BrowseView
    try {
      result = { filter, shelf: await response }
    } catch {
      result = { filter, failed: true }
    }
    if (request === latest) update(result)
  }
}

export const useBrowse = () => {
  const [result, set] = useState<BrowseView>({ filter: {} })
  const [receive] = useState(() => browseResults(set))
  const [view, show] = useOptimistic(result)
  const [pending, start] = useTransition()
  const load = (filter: Filter, shelf?: Shelf) => {
    start(async () => {
      show({ filter, shelf })
      await receive(filter, post<Shelf>(browsePath, filter))
    })
  }
  const search = (filter: Filter) => load(filter)
  const refresh = () => load(view.filter, view.shelf)
  const operation = { pending, failed: view.failed ?? false }
  return { filter: view.filter, shelf: view.shelf, search, refresh, operation }
}

export type Browse = ReturnType<typeof useBrowse>
