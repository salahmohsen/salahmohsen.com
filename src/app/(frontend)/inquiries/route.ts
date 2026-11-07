import configPromise from '@payload-config'
import { getPayload } from 'payload'
import { submitInquiry } from '@/lib/inquiry'

const maxBytes = 16 * 1024

const json = (body: unknown, status: number) => Response.json(body, { status })

/** Public inquiry submission. Accepts JSON or form data from the same origin only. */
export async function POST(request: Request) {
  const origin = request.headers.get('origin')
  if (!origin || new URL(origin).host !== new URL(request.url).host) {
    return json({ ok: false, message: 'Cross-origin submissions are not allowed.' }, 403)
  }
  const length = Number(request.headers.get('content-length') ?? 0)
  if (length > maxBytes) return json({ ok: false, message: 'Submission too large.' }, 413)

  let raw: Record<string, unknown>
  try {
    const type = request.headers.get('content-type') ?? ''
    if (type.includes('application/json')) {
      raw = await request.json()
    } else {
      raw = Object.fromEntries((await request.formData()).entries())
    }
  } catch {
    return json({ ok: false, message: 'Could not read the submission.' }, 400)
  }

  const payload = await getPayload({ config: configPromise })
  const token = raw['cf-turnstile-response'] ?? raw.turnstileToken
  const result = await submitInquiry(payload, raw, {
    turnstileToken: typeof token === 'string' ? token : undefined,
    ip:
      request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      request.headers.get('x-real-ip') ||
      undefined,
    production: process.env.NODE_ENV === 'production',
  })
  return json(result.body, result.status)
}
