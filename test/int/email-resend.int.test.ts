import { getPayload } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import config from '@/payload.config'

import { resendNetwork } from '../resend.test-utils'

vi.hoisted(() => {
  process.env.EMAIL_PROVIDER = 'resend'
  process.env.RESEND_API_KEY = 're_test_key'
  process.env.EMAIL_FROM_ADDRESS = 'site@example.com'
  process.env.EMAIL_FROM_NAME = 'Example Site'
})

const resend = resendNetwork()
const message = { to: 'reader@example.com', subject: 'Hi', html: '<p>Hi</p>' }

describe('email through Resend', () => {
  it('posts the message with the API key', async () => {
    const payload = await getPayload({ config: await config })
    await expect(payload.sendEmail({ ...message, replyTo: 'me@example.com' })).resolves.toEqual({
      id: 'email-1',
    })
    expect(resend.sent).toEqual([
      {
        authorization: 'Bearer re_test_key',
        body: expect.objectContaining({
          from: 'Example Site <site@example.com>',
          to: 'reader@example.com',
          reply_to: 'me@example.com',
          subject: 'Hi',
          html: '<p>Hi</p>',
        }),
      },
    ])
  })

  it('rejects with the status and reason Resend returns', async () => {
    resend.status = 422
    const payload = await getPayload({ config: await config })
    await expect(payload.sendEmail(message)).rejects.toMatchObject({
      name: 'APIError',
      status: 422,
      message: 'Error sending email: validation_error - Recipient refused',
    })
  })
})
