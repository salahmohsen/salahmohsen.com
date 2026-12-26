import { Button } from '@/components/arc/button/button'
import { promptLimit } from '../model/conversation'
import { useCopy } from './desk'
import type { useConversation } from './use-conversation'

export function ComposerHint({ draft }: { draft: string }) {
  const { t, n } = useCopy()
  return (
    <small className="conversation-hint">
      <span>
        <bdi dir="ltr">Ctrl + Enter</bdi> {t('or', 'أو')} <bdi dir="ltr">⌘ + Enter</bdi>
      </span>
      {draft.length > 0 && (
        <bdi dir="ltr">
          {n(draft.length)} / {n(promptLimit)}
        </bdi>
      )}
    </small>
  )
}
export function Waiting({ stop }: { stop: () => void }) {
  const { t } = useCopy()
  return (
    <>
      <Button type="button" size="sm" variant="ghost" onClick={stop}>
        {t('Stop', 'وقّف')}
      </Button>
      <small role="status">{t('Waiting for a reply…', 'مستنيين الرد…')}</small>
    </>
  )
}

export function ConversationStatus({ phase }: Pick<ReturnType<typeof useConversation>, 'phase'>) {
  const { t } = useCopy()
  const feedback = {
    ready: null,
    waiting: null,
    checking: <small role="status">{t('Checking access…', 'بنتأكد من إذن القراءة…')}</small>,
    stopped: (
      <small role="status">
        {t('Stopped. Start a new conversation.', 'وقفنا. ابدأ محادثة جديدة.')}
      </small>
    ),
    expired: (
      <p role="alert">
        {t(
          'This conversation expired after ten minutes of inactivity. Start a new conversation.',
          'عدّت عشر دقايق من غير ما تبعت حاجة. ابدأ محادثة جديدة.',
        )}
      </p>
    ),
    failed: (
      <p role="alert">
        {t(
          'No reply is available. Start a new conversation or check access in Integrations.',
          'مفيش رد متاح. ابدأ محادثة جديدة أو راجع إذن القراءة في الربط.',
        )}
      </p>
    ),
  }
  return feedback[phase]
}
