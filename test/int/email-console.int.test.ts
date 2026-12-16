import { getPayload } from 'payload'
import { describe, expect, it, vi } from 'vitest'

import config from '@/payload.config'

import { resendNetwork } from '../resend.test-utils'

const resend = resendNetwork()

describe('email without a provider', () => {
  it('logs the message and sends nothing', async () => {
    const payload = await getPayload({ config: await config })
    const info = vi.spyOn(payload.logger, 'info')
    await payload.sendEmail({ to: 'reader@example.com', subject: 'Hi', html: '<p>Hi</p>' })
    expect(info).toHaveBeenCalledWith({ msg: expect.stringContaining("To: 'reader@example.com'") })
    expect(resend.sent).toEqual([])
  })
})
