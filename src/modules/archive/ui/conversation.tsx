'use client'
import { useState } from 'react'
import { Button } from '@/components/arc/button/button'
import { Textarea } from '@/components/arc/textarea/textarea'
import { conversationPath, type Answer } from '../model/conversation'
import { useCopy, useOperation } from './desk'
import { post } from './requests'

type Exchange = Answer & { question: string }

function Replies({ messages }: { messages: Exchange[] }) {
  return (
    <div role="log" className="archive-stack">
      {messages.map((m) => (
        <div key={m.continuation} className="archive-line archive-stack">
          <blockquote dir="auto">{m.question}</blockquote>
          <p dir="auto">{m.answer}</p>
        </div>
      ))}
    </div>
  )
}
export function Conversation() {
  const { t } = useCopy()
  const [messages, set] = useState<Exchange[]>([])
  const [draft, write] = useState('')
  const op = useOperation()
  const ask = () =>
    op.run(async () => {
      const question = draft.trim()
      const reply = await post<Answer>(conversationPath, {
        action: 'ask',
        question,
        continuation: messages.at(-1)?.continuation,
      })
      set([...messages.slice(-3), { question, ...reply }])
      write('')
    })
  return (
    <section className="archive-stack">
      <h2>{t('Private conversation', 'محادثة خاصة')}</h2>
      <small>
        {t(
          'Follow up for ten minutes. ChatGPT receives your question and the passages it reads. Nothing is added to your archive.',
          'تقدر تكمّل خلال عشر دقايق. سؤالك والمقاطع المقروءة بتوصل لـ ChatGPT. مفيش حاجة بتتضاف للأرشيف.',
        )}
      </small>
      <Replies messages={op.failed ? [] : messages} />
      {op.failed && (
        <p role="alert">
          {t(
            'The answer was withheld. Check access or start a new conversation.',
            'الرد اتوقف. راجع الصلاحيات أو ابدأ محادثة جديدة.',
          )}
        </p>
      )}
      <form
        className="archive-stack"
        onSubmit={(event) => {
          event.preventDefault()
          if (draft.trim() && !op.pending && !op.failed) ask()
        }}
      >
        <Textarea
          label={t('Your question', 'سؤالك')}
          dir="auto"
          autoComplete="off"
          value={draft}
          maxLength={3000}
          readOnly={op.pending}
          onChange={(event) => write(event.target.value)}
        />
        <div className="archive-row">
          <Button type="submit" disabled={op.pending || op.failed || !draft.trim()}>
            {t('Ask', 'اسأل')}
          </Button>
          {op.pending && <small role="status">{t('Reading…', 'باقرأ…')}</small>}
          {!op.pending && (op.failed || messages.length > 0) && (
            <Button
              type="button"
              variant="ghost"
              onClick={() =>
                op.run(async () => {
                  set([])
                  write('')
                })
              }
            >
              {t('New conversation', 'محادثة جديدة')}
            </Button>
          )}
        </div>
      </form>
    </section>
  )
}
