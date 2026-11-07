import type { Payload } from 'payload'

export type InquiryInput = {
  name: string
  email: string
  message: string
  company?: string
  service?: string
  timing?: string
  budget?: string
  project?: string
}

export type ParseResult =
  | { ok: true; data: InquiryInput; spam: boolean }
  | { ok: false; errors: Record<string, string> }

const limits = {
  name: 120,
  email: 254,
  message: 5000,
  company: 200,
  service: 200,
  timing: 200,
  budget: 200,
  project: 100,
} as const

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')

/** Validates a public submission. A filled honeypot ("website") marks the submission as spam. */
export function parseInquiry(raw: unknown): ParseResult {
  const source = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
  const errors: Record<string, string> = {}
  const data: Record<string, string> = {}

  for (const key of Object.keys(limits) as (keyof typeof limits)[]) {
    const value = text(source[key])
    if (value.length > limits[key]) errors[key] = `Use at most ${limits[key]} characters.`
    else if (value) data[key] = value
  }
  if (!data.name && !errors.name) errors.name = 'Enter your name.'
  if (!data.email && !errors.email) errors.email = 'Enter your email address.'
  else if (data.email && !emailPattern.test(data.email)) errors.email = 'Enter a valid email address.'
  if (!data.message && !errors.message) errors.message = 'Tell me about your project.'

  if (Object.keys(errors).length) return { ok: false, errors }
  return { ok: true, data: data as InquiryInput, spam: text(source.website) !== '' }
}

export type VerifyOutcome = 'passed' | 'failed' | 'unconfigured'

/** Verifies a Cloudflare Turnstile token. Missing secret reports `unconfigured`; the caller decides. */
export async function verifyTurnstile(
  token: string | undefined,
  ip: string | undefined,
  options: { secret?: string; fetch?: typeof fetch } = {},
): Promise<VerifyOutcome> {
  const secret = options.secret ?? process.env.TURNSTILE_SECRET_KEY
  if (!secret) return 'unconfigured'
  if (!token) return 'failed'
  const body = new FormData()
  body.set('secret', secret)
  body.set('response', token)
  if (ip) body.set('remoteip', ip)
  try {
    const response = await (options.fetch ?? fetch)(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      { method: 'POST', body },
    )
    const result = (await response.json()) as { success?: boolean }
    return result.success === true ? 'passed' : 'failed'
  } catch {
    return 'failed'
  }
}

const oneLine = (value: string) => value.replace(/[\r\n]+/g, ' ').slice(0, 200)

/** Emails the owner through Resend. Plain text only. Returns false when unconfigured or failing. */
export async function notifyOwner(
  input: InquiryInput,
  options: { fetch?: typeof fetch; env?: Record<string, string | undefined> } = {},
): Promise<boolean> {
  const env = options.env ?? process.env
  const { RESEND_API_KEY: key, INQUIRY_NOTIFY_TO: to, INQUIRY_NOTIFY_FROM: from } = env
  if (!key || !to || !from) return false
  const lines = [
    `Name: ${input.name}`,
    `Email: ${input.email}`,
    input.company && `Company: ${input.company}`,
    input.service && `Service: ${input.service}`,
    input.timing && `Timing: ${input.timing}`,
    input.budget && `Budget: ${input.budget}`,
    input.project && `Project page: ${input.project}`,
    '',
    input.message,
  ].filter((line): line is string => typeof line === 'string')
  try {
    const response = await (options.fetch ?? fetch)('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from,
        to: [to],
        reply_to: input.email,
        subject: `New inquiry from ${oneLine(input.name)}`,
        text: lines.join('\n'),
      }),
    })
    return response.ok
  } catch {
    return false
  }
}

export type SubmitResult =
  | { status: 200; body: { ok: true } }
  | { status: 400; body: { ok: false; errors: Record<string, string> } }
  | { status: 403 | 503; body: { ok: false; message: string } }

/**
 * Stores a public inquiry. Writes use trusted system access on purpose: the collection itself
 * stays closed to anonymous callers. The stored record is the source of truth, so a failed
 * notification is logged and never reported to the visitor as a failed submission.
 */
export async function submitInquiry(
  payload: Payload,
  raw: unknown,
  context: {
    turnstileToken?: string
    ip?: string
    production?: boolean
    fetch?: typeof fetch
    env?: Record<string, string | undefined>
  },
): Promise<SubmitResult> {
  const parsed = parseInquiry(raw)
  if (parsed.ok === false) return { status: 400, body: { ok: false, errors: parsed.errors } }
  if (parsed.spam) return { status: 200, body: { ok: true } }

  const outcome = await verifyTurnstile(context.turnstileToken, context.ip, {
    secret: context.env?.TURNSTILE_SECRET_KEY,
    fetch: context.fetch,
  })
  if (outcome === 'failed') {
    return { status: 403, body: { ok: false, message: 'Spam check failed. Reload and try again.' } }
  }
  if (outcome === 'unconfigured' && context.production) {
    payload.logger.error('Inquiry rejected: TURNSTILE_SECRET_KEY is not configured.')
    return { status: 503, body: { ok: false, message: 'Contact form unavailable. Email me instead.' } }
  }

  const { project, ...data } = parsed.data
  const site = await payload.find({
    collection: 'sites',
    where: { key: { equals: 'developer' } },
    overrideAccess: false,
    depth: 0,
    limit: 1,
  })
  const sourceProject = project
    ? (
        await payload.find({
          collection: 'projects',
          where: { slug: { equals: project } },
          overrideAccess: false,
          depth: 0,
          limit: 1,
        })
      ).docs[0]
    : undefined

  await payload.create({
    collection: 'inquiries',
    data: { ...data, status: 'new', sourceSite: site.docs[0]?.id, sourceProject: sourceProject?.id },
    overrideAccess: true,
  })

  const notified = await notifyOwner(parsed.data, { fetch: context.fetch, env: context.env })
  if (!notified) payload.logger.warn('Inquiry stored but the owner notification was not sent.')
  return { status: 200, body: { ok: true } }
}
