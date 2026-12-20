'use client'
import {
  Activity as ActivityIcon,
  BookOpen,
  Clock3,
  Compass,
  FolderKanban,
  House,
  Layers,
  LibraryBig,
  MessagesSquare,
  Settings2,
  MessageCircleQuestion,
  Search,
} from 'lucide-react'
import { getMessages } from '@/shared/config/messages'
import './sections.css'
import { useEffect, useState } from 'react'
import { Button } from '@/components/arc/button/button'
import { useCopy } from './desk'
export type View =
  | 'home'
  | 'browse'
  | 'diary'
  | 'all'
  | 'library'
  | 'review'
  | 'inquiries'
  | 'projects'
  | 'conversation'
  | 'integrations'
  | 'discoveries'
type Nav = { view: View; go: (view: View) => void }
const timeZone = 'Africa/Cairo'
const cairoHour = new Intl.DateTimeFormat('en', {
  timeZone,
  hour: 'numeric',
  hourCycle: 'h23',
})
function Greeting() {
  const { ar, t } = useCopy()
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 60000)
    return () => window.clearInterval(timer)
  }, [])
  const date = now.toLocaleDateString(ar ? 'ar-EG' : 'en-GB', {
    dateStyle: 'full',
    timeZone,
  })
  const [firstName] = getMessages(ar ? 'ar' : 'en')
    .core.siteName.trim()
    .split(/\s+/)
  const greeting =
    Number(cairoHour.format(now)) < 12
      ? t('Good morning,', 'صباح الخير يا')
      : t('Good evening,', 'مساء الخير يا')
  return (
    <div>
      <small>
        {date} · {t('Cairo', 'القاهرة')}
      </small>
      <h1>
        {greeting} <bdi>{firstName}</bdi>
      </h1>
    </div>
  )
}
export function Heading({ view, go }: Nav) {
  const { t } = useCopy()
  const items = [
    ['conversation', MessagesSquare, t('Conversation', 'محادثة')],
    ['discoveries', Compass, t('Discoveries', 'احتمالات')],
    ['inquiries', MessageCircleQuestion, t('Inquiries', 'الأسئلة')],
    ['projects', FolderKanban, t('Projects', 'المشروعات')],
    ['review', Layers, t('Review', 'المراجعة')],
    ['browse', Search, t('Browse archive', 'تصفّح الأرشيف')],
    ['integrations', Settings2, t('Integrations', 'الربط')],
  ] as const
  return (
    <header className="desk-bar">
      <Greeting />
      <nav className="archive-row" aria-label={t('Workspace', 'مساحة العمل')}>
        <Button size="sm" variant="ghost" aria-pressed={view === 'home'} onClick={() => go('home')}>
          <House size={16} aria-hidden />
          {t('Home', 'الرئيسية')}
        </Button>
        {items.map(([id, Icon, label]) => (
          <Button
            key={id}
            size="sm"
            variant="ghost"
            aria-pressed={view === id}
            onClick={() => go(id)}
          >
            <Icon size={16} aria-hidden />
            {label}
          </Button>
        ))}
      </nav>
    </header>
  )
}
function revealTab(button: HTMLButtonElement | null) {
  if (!button) return
  const row = button.parentElement
  if (!row || row.scrollWidth <= row.clientWidth) return
  const tab = button.getBoundingClientRect()
  const bar = row.getBoundingClientRect()
  row.scrollBy({ left: tab.left - bar.left + (tab.width - bar.width) / 2 })
}

export function Sections({ view, go }: Nav) {
  const { t } = useCopy()
  const items = [
    ['home', Clock3, t('Recent writing', 'أحدث النصوص')],
    ['diary', BookOpen, t('Diary only', 'اليوميات فقط')],
    ['all', ActivityIcon, t('All activity', 'كل الأنشطة')],
    ['library', LibraryBig, t('Library', 'المكتبة')],
  ] as const
  return (
    <div className="pub-article-bar">
      <nav className="pub-article-tabs" aria-label={t('Browse', 'تصفّح')}>
        {items.map(([id, Icon, label]) => (
          <button
            type="button"
            key={id}
            ref={view === id ? revealTab : undefined}
            aria-pressed={view === id}
            onClick={() => go(id)}
          >
            <Icon size={16} aria-hidden />
            <bdi>{label}</bdi>
          </button>
        ))}
      </nav>
    </div>
  )
}
