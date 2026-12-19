'use client'
import { SquareArrowOutUpRight } from 'lucide-react'
import { Button } from '@/components/arc/button/button'
import { recordUrl } from './requests'
import { useCopy } from './desk'

export function CreateButton({
  collection,
  children,
}: {
  collection: 'entries' | 'inquiries' | 'projects'
  children: string
}) {
  const { t } = useCopy()
  const label = children + t(' in a new tab', ' في تبويب جديد')
  return (
    <Button
      type="button"
      size="sm"
      variant={collection === 'entries' ? 'secondary' : 'primary'}
      title={label}
      aria-label={label}
      onClick={() => window.open(recordUrl(collection, 'create'), '_blank', 'noopener,noreferrer')}
    >
      {children}
      <SquareArrowOutUpRight size={14} aria-hidden />
    </Button>
  )
}
