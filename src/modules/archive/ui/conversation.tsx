'use client'
import { ArrowUp, ExternalLink, LockKeyhole, SquarePen } from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { Button } from '@/components/arc/button/button'
import { Textarea } from '@/components/arc/textarea/textarea'
import { command, type Answer, type Mode } from '../model/conversation'
import { useCopy } from './desk'
import { useConversation, useConversationSession } from './use-conversation'
import './conversation.css'

function AnswerLine({ text }: { text: string }) {
  if (!/\[\d+, \d+\)/u.test(text)) return text
  const parts: React.ReactNode[] = []
  let start = 0
  for (const part of text.matchAll(/(?:\[\p{Nd}+\] )?\[\d+, \d+\)|≈ \d{4}|\d+(?:-\d+)*/gu)) {
    parts.push(
      text.slice(start, part.index),
      <bdi dir="ltr" key={part.index}>
        {part[0]}
      </bdi>,
    )
    start = part.index + part[0].length
  }
  return (
    <span className="conversation-location" dir="auto">
      {parts}
      {text.slice(start)}
    </span>
  )
}

function Reply({ answer, evidence }: Pick<Answer, 'answer' | 'evidence'>) {
  const { t } = useCopy()
  if (evidence)
    return (
      <div
        className="conversation-sources"
        lang={evidence.locale}
        dir={evidence.locale === 'ar' ? 'rtl' : 'ltr'}
      >
        <p dir="auto">{evidence.intro}</p>
        {evidence.sources.map(({ key, label, detail }) => (
          <div key={key}>
            <a
              href={`/admin?read=source&locale=${evidence.locale}#source=${key}`}
              target="_blank"
              rel="noreferrer"
            >
              {label}
              <ExternalLink size={14} aria-hidden />
            </a>
            <AnswerLine text={detail} />
          </div>
        ))}
        <small dir="auto">
          {t(
            'Links open in a new tab and expire with the conversation.',
            'الروابط بتفتح في تبويب جديد وبتنتهي مع المحادثة.',
          )}
        </small>
      </div>
    )
  return (
    <p dir="auto">
      {Array.from(answer.matchAll(/[^\n]+|\n+/gu), (line) => (
        <AnswerLine key={line.index} text={line[0]} />
      ))}
    </p>
  )
}

const limit = 3000

function SessionNote() {
  const { t } = useCopy()
  return (
    <small>
      {t(
        'Follow up within ten minutes. Leaving clears this panel and your draft. Starting over also expires the links.',
        'تقدر تكمّل خلال عشر دقايق. لو خرجت، الكلام والمسودّة هيختفوا من هنا. لو بدأت من جديد، الروابط كمان هتنتهي.',
      )}
    </small>
  )
}

function showReply(reply: Element | null | undefined) {
  if (!(reply instanceof HTMLElement)) return
  reply.focus({ preventScroll: true })
  reply.scrollIntoView({ block: 'start' })
}

function useComposerFocus(
  { messages, ended, reset, phase }: ReturnType<typeof useConversation>,
  log: React.RefObject<HTMLDivElement | null>,
) {
  const latest = messages.at(-1)
  const input = useRef<HTMLTextAreaElement>(null)
  const fresh = useRef<HTMLButtonElement>(null)
  const restarting = useRef(false)

  useLayoutEffect(() => {
    if (phase === 'checking' || phase === 'waiting') return
    if (ended) {
      restarting.current = false
      fresh.current?.focus()
    } else if (restarting.current) {
      restarting.current = false
      input.current?.focus()
    } else if (latest && input.current?.form?.contains(document.activeElement)) {
      showReply(log.current?.lastElementChild)
    }
  }, [latest, ended, messages, log, phase])

  const restart = (selected: Mode) => {
    restarting.current = true
    reset(selected)
  }
  return { input, fresh, restart }
}

function sendShortcut(event: React.KeyboardEvent<HTMLTextAreaElement>) {
  if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.nativeEvent.isComposing)
    return
  event.preventDefault()
  if (!event.repeat) event.currentTarget.form?.requestSubmit()
}

function selection(draft: string) {
  if (draft === '/incognito') return 'incognito'
  if (draft === '/new') return 'new'
  return undefined
}
function ModeNote({ chat }: { chat: ReturnType<typeof useConversation> }) {
  const { t } = useCopy()
  const mode = chat.ended ? undefined : (chat.mode ?? 'initial')
  return (
    <small aria-live="polite">
      {mode === 'incognito'
        ? t(
            'Incognito is on. Same read access, no earlier chat or source links. Choose New conversation to exit.',
            'وضع التخفّي شغّال. نفس إذن القراءة، من غير الكلام اللي فات أو روابط للمصادر. اختار «محادثة جديدة» عشان تخرج.',
          )
        : mode === 'new'
          ? t(
              'A new temporary Brain conversation has started. Incognito is off.',
              'بدأنا محادثة مؤقتة جديدة في برين. وضع التخفّي مقفول.',
            )
          : mode && t('Temporary Brain conversation', 'محادثة مؤقتة في برين')}
    </small>
  )
}

function ComposerHint({ draft }: { draft: string }) {
  const { t, n } = useCopy()
  return (
    <small className="conversation-hint">
      <span>
        <bdi dir="ltr">Ctrl + Enter</bdi> {t('or', 'أو')} <bdi dir="ltr">⌘ + Enter</bdi>
      </span>
      {draft.length > 0 && (
        <bdi dir="ltr">
          {n(draft.length)} / {n(limit)}
        </bdi>
      )}
    </small>
  )
}
function Composer({
  chat,
  log,
}: {
  chat: ReturnType<typeof useConversation>
  log: React.RefObject<HTMLDivElement | null>
}) {
  const { t } = useCopy()
  const { messages, draft, write, phase, ask, ended } = chat
  const waiting = phase === 'waiting'
  const latest = messages.at(-1)
  const selected = selection(draft)
  const invalid = command(draft) && !selected
  const { input, fresh, restart } = useComposerFocus(chat, log)
  return (
    <form
      className="archive-stack"
      onSubmit={(event) => {
        event.preventDefault()
        input.current?.focus({ preventScroll: true })
        if (selected) restart(selected)
        else void ask()
      }}
    >
      {!ended && (
        <Textarea
          ref={input}
          label={latest ? t('Follow-up question', 'سؤال تاني') : t('Your question', 'سؤالك')}
          dir="auto"
          autoComplete="off"
          value={draft}
          error={
            invalid
              ? t('Send /new or /incognito on its own.', 'ابعت /new أو /incognito لوحدها.')
              : undefined
          }
          rows={3}
          maxLength={limit}
          readOnly={waiting}
          aria-keyshortcuts="Control+Enter Meta+Enter"
          onKeyDown={sendShortcut}
          onChange={(event) => write(event.target.value)}
        />
      )}
      <div className="archive-row">
        {!ended && (
          <Button type="submit" loading={waiting} disabled={invalid || !draft.trim()}>
            <ArrowUp size={16} aria-hidden />
            {t('Send', 'ابعت')}
          </Button>
        )}
        {waiting && <small role="status">{t('Waiting for a reply…', 'مستنيين الرد…')}</small>}
        <Button
          ref={fresh}
          type="button"
          disabled={phase === 'checking'}
          size="sm"
          variant={ended ? 'primary' : 'ghost'}
          onClick={() => restart('new')}
        >
          <SquarePen size={16} aria-hidden />
          {t('New conversation', 'محادثة جديدة')}
        </Button>
        <Button
          type="button"
          disabled={phase === 'checking'}
          size="sm"
          variant="ghost"
          onClick={() => restart('incognito')}
        >
          {t('Start Incognito', 'ابدأ وضع التخفّي')}
        </Button>
        {phase === 'ready' && <ComposerHint draft={draft} />}
      </div>
      <ModeNote chat={chat} />
      {!ended && <SessionNote />}
    </form>
  )
}

function Thread() {
  const { t } = useCopy()
  const chat = useConversation()
  const { messages, phase } = chat
  const log = useRef<HTMLDivElement>(null)
  return (
    <section className="archive-stack desk-conversation">
      <header>
        <h2>{t('Private conversation', 'محادثة خاصة')}</h2>
        <small>
          <LockKeyhole size={14} aria-hidden />
          {t(
            'ChatGPT receives your question, recent exchanges and selected titles and passages. Brain only reads. It doesn’t save chats or learn from them.',
            'سؤالك وآخر جزء من المحادثة والعناوين والمقاطع المختارة بيوصلوا لـ ChatGPT. برين بيقرأ بس، مش بيحفظ المحادثات ولا بيتعلّم منها.',
          )}
        </small>
      </header>
      <div role="log" aria-label={t('Conversation', 'المحادثة')} ref={log}>
        {messages.map(({ question, answer, continuation, evidence }) => (
          <article key={continuation} tabIndex={-1} className="archive-stack">
            <blockquote dir="auto">{question}</blockquote>
            <Reply answer={answer} evidence={evidence} />
          </article>
        ))}
      </div>
      {phase === 'checking' && (
        <small role="status">{t('Checking access…', 'بنتأكد من إذن القراءة…')}</small>
      )}
      {(phase === 'failed' || phase === 'expired') && (
        <p role="alert">
          {phase === 'expired'
            ? t(
                'This conversation expired after ten minutes of inactivity. Start a new conversation.',
                'عدّت عشر دقايق من غير ما تبعت حاجة. ابدأ محادثة جديدة.',
              )
            : t(
                'No reply is available. Start a new conversation or check access in Integrations.',
                'مفيش رد متاح. ابدأ محادثة جديدة أو راجع إذن القراءة في الربط.',
              )}
        </p>
      )}
      <Composer chat={chat} log={log} />
    </section>
  )
}

export function Conversation() {
  const session = useConversationSession()
  return session === null ? null : <Thread key={session} />
}
