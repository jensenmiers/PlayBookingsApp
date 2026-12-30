import {
  LazyResendEmailClient,
  readBookingEmailConfig,
} from '@/services/bookingConfirmationEmailService'

export async function sendCancellationRefundFailureAlert(bookingId: string, refundId: string): Promise<void> {
  const config = readBookingEmailConfig()
  const to = config.overrideTo ? [config.overrideTo] : config.bcc
  if (!config.apiKey || !to.length || (process.env.VERCEL_ENV !== 'production' && !config.overrideTo)) {
    throw new Error('Refund failure email recipients are not configured for this environment')
  }

  const resend = new LazyResendEmailClient(config.apiKey)
  const { data, error } = await resend.emails.send({
    from: config.from,
    to,
    subject: 'Play Bookings refund failed',
    text: `Stripe could not complete the cancellation refund for booking ${bookingId}. Review refund ${refundId} in Stripe and arrange reimbursement if needed.`,
  }, { idempotencyKey: `booking-refund-failed/${refundId}` })
  if (error || !data?.id) {
    throw new Error(`Failed to send cancellation refund alert: ${error?.message ?? 'No email ID returned'}`)
  }
}
