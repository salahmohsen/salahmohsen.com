'use client'

import Script from 'next/script'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Alert } from '@/components/arc/alert/alert'
import { Button } from '@/components/arc/button/button'
import { Input } from '@/components/arc/input/input'
import { Select } from '@/components/arc/select/select'
import { Textarea } from '@/components/arc/textarea/textarea'
import styles from './ContactForm.module.css'

declare global {
  interface Window {
    turnstile?: {
      render: (el: HTMLElement, options: Record<string, unknown>) => string
      reset: (id?: string) => void
      remove: (id?: string) => void
    }
  }
}

type State =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'success' }
  | { kind: 'error'; message: string; fields?: Record<string, string> }

const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY

export function ContactForm({
  services,
  project,
}: {
  services: string[]
  project?: string
}) {
  const [state, setState] = useState<State>({ kind: 'idle' })
  const [token, setToken] = useState('')
  const box = useRef<HTMLDivElement>(null)
  const widget = useRef<string | undefined>(undefined)
  const status = useRef<HTMLDivElement>(null)

  const mount = useCallback(() => {
    if (!siteKey || !box.current || !window.turnstile || widget.current) return
    widget.current = window.turnstile.render(box.current, {
      sitekey: siteKey,
      callback: (value: string) => setToken(value),
      'expired-callback': () => setToken(''),
      'error-callback': () => setToken(''),
    })
  }, [])

  useEffect(() => {
    mount()
    return () => {
      if (widget.current) window.turnstile?.remove(widget.current)
      widget.current = undefined
    }
  }, [mount])

  useEffect(() => {
    if (state.kind === 'success' || state.kind === 'error') status.current?.focus()
  }, [state.kind])

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    setState({ kind: 'sending' })
    const data = Object.fromEntries(new FormData(form).entries())
    if (project) data.project = project
    if (token) data['cf-turnstile-response'] = token

    try {
      const response = await fetch('/inquiries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      const result = (await response.json().catch(() => ({}))) as {
        ok?: boolean
        errors?: Record<string, string>
        message?: string
      }
      if (response.ok && result.ok) {
        form.reset()
        setState({ kind: 'success' })
        return
      }
      if (widget.current) window.turnstile?.reset(widget.current)
      setToken('')
      setState({
        kind: 'error',
        message:
          result.message ??
          (result.errors
            ? 'Check the highlighted fields and send again.'
            : 'Your message was not sent. Try again, or email me directly.'),
        fields: result.errors,
      })
    } catch {
      setState({
        kind: 'error',
        message: 'Could not reach the server. Check your connection, or email me directly.',
      })
    }
  }

  const fields = state.kind === 'error' ? (state.fields ?? {}) : {}
  const sending = state.kind === 'sending'

  return (
    <form className={styles.form} onSubmit={onSubmit} noValidate>
      {siteKey ? (
        <Script
          src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
          strategy="lazyOnload"
          onReady={mount}
        />
      ) : null}

      <div className={styles.row}>
        <Input name="name" label="Your name" error={fields.name} autoComplete="name" required />
        <Input name="email" label="Email" type="email" error={fields.email} autoComplete="email" required />
      </div>
      <div className={styles.row}>
        <Input name="company" label="Company (optional)" error={fields.company} autoComplete="organization" />
        <Select
          name="service"
          label="What do you need? (optional)"
          placeholder="Not sure yet"
          options={services.map((service) => ({ value: service, label: service }))}
        />
      </div>
      <div className={styles.row}>
        <Input name="timing" label="Ideal timing (optional)" error={fields.timing} />
        <Input name="budget" label="Budget range (optional)" error={fields.budget} />
      </div>
      <Textarea name="message" label="About the project" error={fields.message} required />

      <div className={styles.honeypot} aria-hidden="true">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      {siteKey ? <div ref={box} /> : null}

      <div ref={status} tabIndex={-1} role="status" aria-live="polite" className={styles.status}>
        {state.kind === 'success' ? (
          <Alert tone="success" title="Message received">
            I read every inquiry and reply by email.
          </Alert>
        ) : null}
        {state.kind === 'error' ? (
          <Alert tone="danger" title="Not sent">
            {state.message}
          </Alert>
        ) : null}
      </div>

      <Button type="submit" loading={sending} disabled={sending || (Boolean(siteKey) && !token)}>
        {state.kind === 'error' ? 'Send again' : 'Send inquiry'}
      </Button>
    </form>
  )
}
