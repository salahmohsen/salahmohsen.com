'use client'

import Link from 'next/link'
import { useEffect, useId, useState } from 'react'

const links = [
  { label: 'Work', href: '/#work' },
  { label: 'Services', href: '/#services' },
  { label: 'About', href: '/#about' },
  { label: 'Contact', href: '/#contact' },
]

export function SiteHeader({ action }: { action: { label: string; href: string } }) {
  const [open, setOpen] = useState(false)
  const id = useId()

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <header className="header">
      <div className="wrap header__bar">
        <Link className="wordmark" href="/" onClick={() => setOpen(false)}>
          Salah Mohsen
          <span lang="ar" dir="rtl">
            صلاح محسن
          </span>
        </Link>
        <button
          type="button"
          className="menu-toggle"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? 'Close' : 'Menu'}
        </button>
        <nav id={id} className="nav" aria-label="Main" data-open={open}>
          {links.map((link) => (
            <Link key={link.href} href={link.href} onClick={() => setOpen(false)}>
              {link.label}
            </Link>
          ))}
          <Link className="btn btn--lapis" href={action.href} onClick={() => setOpen(false)}>
            {action.label}
          </Link>
        </nav>
      </div>
    </header>
  )
}
