import { useAuth } from '@payloadcms/ui'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { z } from 'zod'
import {
  conversationPath,
  evidence,
  visibleTurns,
  type Answer,
  type Connection,
} from '../model/conversation'
import { post } from './requests'

const reply = z.strictObject({
  answer: z.string().max(4000).regex(/\S/),
  continuation: z.uuid(),
  evidence: evidence.optional(),
}) satisfies z.ZodType<Answer>

type Exchange = Answer & { question: string }
type End = 'expired' | 'failed' | 'checking'
type Thread = {
  phase: 'ready' | 'waiting' | End
  messages: Exchange[]
  expires?: number
}

const idleWindow = 10 * 60 * 1000
const expired = (expires?: number) => expires !== undefined && Date.now() >= expires

async function followUp(messages: Exchange[], question: string, signal: AbortSignal) {
  const input = { action: 'ask', question, continuation: messages.at(-1)?.continuation }
  const result = reply.parse(await post<unknown>(conversationPath, input, signal))
  return [...messages.slice(1 - visibleTurns), { question, ...result }]
}

export function useConversationSession() {
  const { user } = useAuth()
  if (!user) return null
  return '_sid' in user && typeof user._sid === 'string' ? user._sid : user.id
}

export function useConversation() {
  const [draft, write] = useState('')
  const [thread, set] = useState<Thread>({ phase: 'ready', messages: [] })
  const pending = useRef<AbortController | null>(null)
  const access = useRef<AbortController | null>(null)
  const clear = useCallback((phase: End | 'ready') => {
    access.current?.abort()
    pending.current?.abort()
    pending.current = null
    set({ phase, messages: [] })
    write('')
  }, [])

  useLayoutEffect(() => {
    const leave = () => clear('ready')
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      access.current?.abort()
      pending.current?.abort()
    }
  }, [clear])

  const { messages, phase, expires } = thread
  useEffect(() => {
    if (!expires) return
    const timer = window.setTimeout(() => clear('expired'), expires - Date.now())
    return () => window.clearTimeout(timer)
  }, [expires, clear])

  const checkAccess = useCallback(
    async (starting: boolean) => {
      access.current?.abort()
      const check = new AbortController()
      access.current = check
      try {
        const items = await post<Connection[]>(conversationPath, { action: 'status' }, check.signal)
        const desk = items.find((item) => item.environment === 'dashboard')
        if (check.signal.aborted) return
        if (!desk?.available || !desk.granted) clear('failed')
        else if (starting) clear('ready')
      } catch {
        if (!check.signal.aborted) clear('failed')
      }
    },
    [clear],
  )

  const ended = phase !== 'ready' && phase !== 'waiting'
  useEffect(() => {
    if (ended) return
    const refresh = () => {
      if (expired(expires)) clear('expired')
      else void checkAccess(false)
    }
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [checkAccess, clear, ended, expires])

  async function ask() {
    const question = draft.trim()
    if (!question || phase !== 'ready' || pending.current) return
    if (expired(expires)) return clear('expired')
    const controller = new AbortController()
    pending.current = controller
    set({ ...thread, phase: 'waiting' })
    try {
      const next = await followUp(messages, question, controller.signal)
      if (controller.signal.aborted) return
      if (expired(expires)) return clear('expired')
      set({ phase: 'ready', messages: next, expires: Date.now() + idleWindow })
      write('')
    } catch {
      if (!controller.signal.aborted) clear('failed')
    } finally {
      if (pending.current === controller) pending.current = null
    }
  }
  function reset() {
    clear('checking')
    void checkAccess(true)
  }
  return { messages, draft, write, phase, ended, ask, reset }
}
