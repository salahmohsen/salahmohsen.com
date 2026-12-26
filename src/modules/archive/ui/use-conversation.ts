import { useAuth } from '@payloadcms/ui'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { z } from 'zod'
import {
  conversationPath,
  dashboardReplyLimit,
  evidence,
  idleWindow,
  command,
  mode,
  visibleTurns,
  type Answer,
  type Mode,
} from '../model/conversation'
import { post } from './requests'

const admitted = z.strictObject({ turnId: z.uuid(), pollAfterMs: z.int().min(2000).max(3000) })
const reply = z.strictObject({
  status: z.literal('completed'),
  answer: z.string().max(dashboardReplyLimit).regex(/\S/),
  continuation: z.uuid(),
  evidence: evidence.optional(),
}) satisfies z.ZodType<Answer>

type Exchange = Answer & { question: string }
type End = 'stopped' | 'expired' | 'failed' | 'checking'
type Thread = {
  phase: 'ready' | 'waiting' | End
  messages: Exchange[]
  expires?: number
  mode?: Mode
  boundary?: string
  continuation?: string
}

const fence = z.strictObject({ boundary: z.uuid() })
const initial = fence.extend({ remaining: z.int().min(0).max(idleWindow) })
const switched = fence.extend({ mode, continuation: z.uuid() })
const expired = (expires?: number) => expires !== undefined && Date.now() >= expires

async function boundary(signal: AbortSignal) {
  const started = Date.now()
  const { boundary, remaining } = initial.parse(
    await post<unknown>(conversationPath, { action: 'boundary' }, signal),
  )
  return { boundary, expires: started + remaining }
}

async function start(signal: AbortSignal, selected?: Mode, previous?: string) {
  if (!selected) return { phase: 'ready' as const, messages: [], ...(await boundary(signal)) }
  const current = previous ?? (await boundary(signal)).boundary
  const input = { action: 'reset', mode: selected, boundary: current }
  const result = switched.parse(await post<unknown>(conversationPath, input, signal))
  if (result.mode !== selected || result.boundary === current) throw new Error('Unconfirmed')
  return { ...result, phase: 'ready' as const, messages: [], expires: Date.now() + idleWindow }
}

const running = z.strictObject({ status: z.literal('running') })

async function pollReply(turnId: string, pollAfterMs: number, signal: AbortSignal) {
  for (;;) {
    const response = await post<unknown>(conversationPath, { action: 'poll', turnId }, signal)
    if (!running.safeParse(response).success) return reply.parse(response)
    await new Promise<void>((resolve) => window.setTimeout(resolve, pollAfterMs))
    signal.throwIfAborted()
  }
}

async function waitForReply(input: object, signal: AbortSignal) {
  const { turnId, pollAfterMs } = admitted.parse(await post(conversationPath, input))
  const cancel = () => {
    void post(conversationPath, { action: 'cancel', turnId }).catch(() => undefined)
  }
  if (signal.aborted) cancel()
  signal.throwIfAborted()
  signal.addEventListener('abort', cancel, { once: true })
  try {
    return await pollReply(turnId, pollAfterMs, signal)
  } catch (error) {
    if (!signal.aborted) cancel()
    throw error
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}

async function followUp(thread: Thread, question: string, signal: AbortSignal) {
  const input = {
    action: 'ask',
    question,
    continuation: thread.continuation,
    boundary: thread.boundary,
  }
  const result = await waitForReply(input, signal)
  const messages = [...thread.messages.slice(1 - visibleTurns), { question, ...result }]
  return {
    ...thread,
    phase: 'ready' as const,
    messages,
    continuation: result.continuation,
    expires: Date.now() + idleWindow,
  }
}

export function useConversationSession() {
  const { user } = useAuth()
  if (!user) return null
  return '_sid' in user && typeof user._sid === 'string' ? user._sid : user.id
}

function useSessionChecks(thread: Thread, clear: (phase: End) => void) {
  const { expires, boundary: current } = thread
  useEffect(() => {
    if (!expires) return
    const timer = window.setTimeout(() => clear('expired'), expires - Date.now())
    return () => window.clearTimeout(timer)
  }, [expires, clear])

  useEffect(() => {
    if (!current) return
    let access: AbortController | undefined
    const refresh = () => void checkAccess()
    async function checkAccess() {
      if (expired(expires)) return clear('expired')
      access?.abort()
      const check = new AbortController()
      access = check
      try {
        const latest = await boundary(check.signal)
        if (!check.signal.aborted && latest.boundary !== current) clear('failed')
      } catch {
        if (!check.signal.aborted) clear('failed')
      }
    }
    window.addEventListener('focus', refresh)
    return () => {
      access?.abort()
      window.removeEventListener('focus', refresh)
    }
  }, [current, expires, clear])
}

export function useConversation() {
  const [draft, write] = useState('')
  const [thread, set] = useState<Thread>({ phase: 'checking', messages: [] })
  const pending = useRef<AbortController | null>(null)
  const clear = useCallback((phase: End) => {
    pending.current?.abort()
    pending.current = null
    set({ phase, messages: [] })
    write('')
  }, [])
  const open = useCallback(
    (selected?: Mode, previous?: string) => {
      const controller = new AbortController()
      pending.current = controller
      void start(controller.signal, selected, previous).then(
        (next) => {
          if (controller.signal.aborted) return
          pending.current = null
          set(next)
        },
        () => {
          if (!controller.signal.aborted) clear('failed')
        },
      )
    },
    [clear],
  )

  useLayoutEffect(() => {
    open()
    const leave = () => clear('failed')
    window.addEventListener('pagehide', leave)
    return () => {
      window.removeEventListener('pagehide', leave)
      pending.current?.abort()
    }
  }, [clear, open])
  useSessionChecks(thread, clear)
  const { messages, phase, expires } = thread
  const ended = phase !== 'ready' && phase !== 'waiting'
  function reset(selected: Mode) {
    if (phase === 'checking') return
    clear('checking')
    open(selected, thread.boundary)
  }
  async function ask() {
    const question = draft.trim()
    if (!question || command(question) || phase !== 'ready' || pending.current) return
    if (expired(expires)) return clear('expired')
    const controller = new AbortController()
    pending.current = controller
    set({ ...thread, phase: 'waiting', expires: undefined })
    try {
      const next = await followUp(thread, question, controller.signal)
      if (controller.signal.aborted) return
      set(next)
      write('')
    } catch {
      if (!controller.signal.aborted) clear('failed')
    } finally {
      if (pending.current === controller) pending.current = null
    }
  }
  return {
    messages,
    draft,
    write,
    phase,
    ended,
    ask,
    reset,
    stop: () => clear('stopped'),
    mode: thread.mode,
  }
}
