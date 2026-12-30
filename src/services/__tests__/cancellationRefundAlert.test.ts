import { sendCancellationRefundFailureAlert } from '../cancellationRefundAlert'
import { LazyResendEmailClient, readBookingEmailConfig } from '../bookingConfirmationEmailService'

const mockSend = jest.fn()
jest.mock('../bookingConfirmationEmailService', () => ({
  readBookingEmailConfig: jest.fn(),
  LazyResendEmailClient: jest.fn(),
}))

const config = {
  apiKey: 'test-key',
  from: 'Play Bookings <bookings@example.com>',
  replyTo: 'ops@example.com',
  bcc: ['ops@example.com'],
  overrideTo: null,
  appUrl: 'https://example.com',
}

describe('cancellation refund failure alert', () => {
  const originalEnv = process.env

  beforeEach(() => {
    jest.resetAllMocks()
    process.env = { ...originalEnv, VERCEL_ENV: 'production' }
    jest.mocked(readBookingEmailConfig).mockReturnValue(config)
    jest.mocked(LazyResendEmailClient).mockImplementation(() => ({ emails: { send: mockSend } }))
    mockSend.mockResolvedValue({ data: { id: 'email-1' } })
  })

  afterEach(() => {
    process.env = originalEnv
  })

  it('sends the booking and refund reference to ops with a stable idempotency key', async () => {
    await sendCancellationRefundFailureAlert('booking-1', 're_1')
    expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({
      to: ['ops@example.com'],
      text: expect.stringMatching(/booking-1.*re_1/),
    }), { idempotencyKey: 'booking-refund-failed/re_1' })
  })

  it('uses the override inbox in preview', async () => {
    process.env.VERCEL_ENV = 'preview'
    jest.mocked(readBookingEmailConfig).mockReturnValue({ ...config, overrideTo: 'test@example.com' })
    await sendCancellationRefundFailureAlert('booking-1', 're_1')
    expect(mockSend).toHaveBeenCalledWith(expect.objectContaining({ to: ['test@example.com'] }), expect.anything())
  })

  it('surfaces an email failure for webhook retry', async () => {
    mockSend.mockResolvedValue({ error: { message: 'Resend unavailable' } })
    await expect(sendCancellationRefundFailureAlert('booking-1', 're_1')).rejects.toThrow('Resend unavailable')
  })
})
