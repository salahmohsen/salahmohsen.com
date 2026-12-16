import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { afterAll, beforeAll, beforeEach } from 'vitest'

type SentEmail = { authorization: string | null; body: unknown }

/** Answers Resend's send endpoint and Payload telemetry for the calling test file, and fails any other outbound request. */
export const resendNetwork = () => {
  const resend = { sent: [] as SentEmail[], status: 200 }
  const server = setupServer(
    http.post(
      'https://telemetry.payloadcms.com/events',
      () => new HttpResponse(null, { status: 204 }),
    ),
    http.post('https://api.resend.com/emails', async ({ request }) => {
      resend.sent.push({
        authorization: request.headers.get('authorization'),
        body: await request.json(),
      })
      if (resend.status === 200) return HttpResponse.json({ id: `email-${resend.sent.length}` })
      return HttpResponse.json(
        { statusCode: resend.status, name: 'validation_error', message: 'Recipient refused' },
        { status: resend.status },
      )
    }),
  )
  beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
  beforeEach(() => {
    resend.sent = []
    resend.status = 200
  })
  afterAll(() => server.close())
  return resend
}
