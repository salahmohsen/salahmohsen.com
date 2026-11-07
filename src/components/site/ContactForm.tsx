'use client'

import Script from 'next/script'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Arrow } from './Arrow'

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
    <form className="form" onSubmit={onSubmit} noValidate>
      {siteKey ? (
        <Script
          src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
          strategy="lazyOnload"
          onReady={mount}
        />
      ) : null}

      <div className="form__row">
        <Field name="name" label="Your name" error={fields.name} autoComplete="name" required />
        <Field
          name="email"
          label="Email"
          type="email"
          error={fields.email}
          autoComplete="email"
          required
        />
      </div>
      <div className="form__row">
        <Field name="company" label="Company" optional error={fields.company} autoComplete="organization" />
        <div className="field">
          <label htmlFor="service">
            What do you need? <small>(optional)</small>
          </label>
          <select id="service" name="service" defaultValue="">
            <option value="">Not sure yet</option>
            {services.map((service) => (
              <option key={service}>{service}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="form__row">
        <Field name="timing" label="Ideal timing" optional error={fields.timing} />
        <Field name="budget" label="Budget range" optional error={fields.budget} />
      </div>
      <div className="field">
        <label htmlFor="message">About the project</label>
        <textarea
          id="message"
          name="message"
          required
          aria-invalid={fields.message ? true : undefined}
          aria-describedby={fields.message ? 'message-error' : undefined}
        />
        {fields.message ? (
          <p className="field__error" id="message-error">
            {fields.message}
          </p>
        ) : null}
      </div>

      {/* Honeypot: people never see or fill this. */}
      <div className="hp" aria-hidden="true">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      {siteKey ? <div ref={box} /> : null}

      <div ref={status} tabIndex={-1} role="status" aria-live="polite">
        {state.kind === 'success' ? (
          <p className="form__status form__status--ok">
            Message received. I read every inquiry and reply by email.
          </p>
        ) : null}
        {state.kind === 'error' ? (
          <p className="form__status form__status--error">{state.message}</p>
        ) : null}
      </div>

      <button
        className="btn btn--lapis"
        type="submit"
        disabled={sending || (Boolean(siteKey) && !token)}
      >
        {sending ? 'Sending…' : state.kind === 'error' ? 'Send again' : 'Send inquiry'}
        <Arrow />
      </button>
    </form>
  )
}

function Field({
  name,
  label,
  type = 'text',
  error,
  optional,
  required,
  autoComplete,
}: {
  name: string
  label: string
  type?: string
  error?: string
  optional?: boolean
  required?: boolean
  autoComplete?: string
}) {
  const errorId = `${name}-error`
  return (
    <div className="field">
      <label htmlFor={name}>
        {label}
        {optional ? <small> (optional)</small> : null}
      </label>
      <input
        id={name}
        name={name}
        type={type}
        required={required}
        autoComplete={autoComplete}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? errorId : undefined}
      />
      {error ? (
        <p className="field__error" id={errorId}>
          {error}
        </p>
      ) : null}
    </div>
  )
}
