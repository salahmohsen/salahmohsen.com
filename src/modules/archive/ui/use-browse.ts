'use client'
import { useOptimistic, useRef, useState } from 'react'
import { browsePath, type Filter, type Shelf } from '../model/browse'
import { useOperation } from './desk'
import { post } from './requests'

type BrowseView = { filter: Filter; shelf?: Shelf }

export const useBrowse = () => {
  const last = useRef(0)
  const [result, set] = useState<BrowseView>({ filter: {} })
  const [view, show] = useOptimistic(result)
  const operation = useOperation()
  const load = (next: BrowseView) => {
    const request = ++last.current
    operation.run(async () => {
      show(next)
      const { filter } = next
      let shelf
      try {
        shelf = await post<Shelf>(browsePath, filter)
      } finally {
        if (last.current === request) set({ filter, shelf })
      }
    })
  }
  const search = (filter: Filter) => load({ filter })
  const refresh = () => load(view)
  return { ...view, search, refresh, operation }
}

export type Browse = ReturnType<typeof useBrowse>
