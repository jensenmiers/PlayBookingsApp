import { stripe } from '@/lib/stripe'
import { BookingRepository } from '@/repositories/bookingRepository'
import { PaymentRepository } from '@/repositories/paymentRepository'
import type { Booking, Payment } from '@/types'
import { BookingService } from '../bookingService'
import { PaymentService } from '../paymentService'
import { BookingConfirmationEmailService } from '../bookingConfirmationEmailService'
import { sendCancellationRefundFailureAlert } from '../cancellationRefundAlert'

jest.mock('@/lib/stripe', () => ({
  stripe: {
    paymentIntents: { retrieve: jest.fn(), cancel: jest.fn() },
    checkout: { sessions: { retrieve: jest.fn(), expire: jest.fn(), list: jest.fn() } },
    refunds: { create: jest.fn(), list: jest.fn() },
  },
}))
jest.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    from: () => ({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      single: async () => ({ data: { booking_mode: 'instant_slots' } }),
    }),
  }),
}))
jest.mock('@/repositories/bookingRepository')
jest.mock('@/repositories/paymentRepository')
jest.mock('../auditService')
jest.mock('../bookingRequestEmailService')
jest.mock('../bookingConfirmationEmailService')
jest.mock('../cancellationRefundAlert')

const intentId = 'pi_current'
const sessionId = 'cs_current'

function setup({ checkout = false, date = '2099-11-28' } = {}) {
  let booking = {
    id: 'booking-1', venue_id: 'venue-1', renter_id: 'renter-1',
    date, start_time: '08:00:00', status: 'pending',
  } as Booking
  let payment = {
    id: 'payment-1', booking_id: booking.id, status: 'pending', amount: 100,
    stripe_payment_intent_id: checkout ? null : intentId,
    stripe_checkout_session_id: checkout ? sessionId : null,
  } as Payment

  const bookings = jest.mocked(BookingRepository.prototype)
  const payments = jest.mocked(PaymentRepository.prototype)
  const cancel = () => new BookingService().cancelBooking(booking.id, booking.renter_id)
  bookings.findById.mockImplementation(async () => booking)
  bookings.findForPaymentWebhook.mockImplementation(async () => booking)
  bookings.update.mockImplementation(async (_id, change) => (booking = { ...booking, ...change }))
  payments.findByBookingId.mockImplementation(async () => payment)
  payments.findByCheckoutSessionId.mockImplementation(async () => checkout ? payment : null)
  payments.findByStripePaymentIntentId.mockImplementation(async () =>
    payment.stripe_payment_intent_id === intentId ? payment : null)
  payments.recordRefundTotal.mockImplementation(async (id, total, session) => {
    if (payment.stripe_payment_intent_id !== id && session !== payment.stripe_checkout_session_id) return false
    payment = { ...payment, status: 'refunded', refund_amount: total, stripe_payment_intent_id: id }
    return true
  })

  const markPaid = (id: string) => {
    payment = { ...payment, status: 'paid', stripe_payment_intent_id: id }
    return payment
  }
  return { cancel, bookings, payments, getPayment: () => payment, markPaid }
}

const succeededIntent = {
  id: intentId, status: 'succeeded', amount_received: 10000, metadata: { booking_id: 'booking-1' },
}

describe('cancelling before payment confirmation', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    ;(stripe.paymentIntents.retrieve as jest.Mock).mockResolvedValue(succeededIntent)
    ;(stripe.checkout.sessions.retrieve as jest.Mock).mockResolvedValue({
      id: sessionId, status: 'complete', payment_status: 'paid', payment_intent: intentId,
      amount_total: 10000, metadata: { booking_id: 'booking-1' },
    })
    ;(stripe.refunds.create as jest.Mock).mockResolvedValue({ id: 're_current', amount: 10000, status: 'succeeded' })
  })

  it.each([false, true])('refunds a paid booking after a reload with Checkout = %s', async checkout => {
    const { cancel, getPayment, payments } = setup({ checkout })

    await expect(cancel()).resolves.toMatchObject({
      booking: { status: 'cancelled' }, refundIssued: true, refundAmount: 100, refundId: 're_current',
    })
    expect(stripe.refunds.create).toHaveBeenCalledWith(
      { payment_intent: intentId, reason: 'requested_by_customer', metadata: { cancellation_booking_id: 'booking-1' } },
      { idempotencyKey: `booking-cancellation:${intentId}` },
    )
    expect(payments.recordRefundTotal).toHaveBeenCalledWith(intentId, 100, checkout ? sessionId : undefined)
    expect(getPayment()).toMatchObject({ status: 'refunded', stripe_payment_intent_id: intentId })
  })

  it.each(['succeeded', 'failed'] as const)('cancels immediately and tracks a pending refund that later %s', async status => {
    const { cancel, bookings, payments, getPayment } = setup()
    const refund = { id: 're_current', amount: 10000, payment_intent: intentId, charge: 'ch_current',
      metadata: { cancellation_booking_id: 'booking-1' }, status: 'pending' }
    jest.mocked(stripe.refunds.create).mockResolvedValueOnce(refund as unknown as Awaited<ReturnType<typeof stripe.refunds.create>>)
    await expect(cancel()).resolves.toMatchObject({
      booking: { status: 'cancelled', cancellation_refund_status: 'pending' },
      refundIssued: false, refundStatus: 'pending', refundId: 're_current',
    })
    expect(payments.trackCancellationRefund).toHaveBeenCalledWith('booking-1', 're_current', 'pending', 10000)
    expect(getPayment().status).toBe('pending')
    expect(sendCancellationRefundFailureAlert).not.toHaveBeenCalled()

    const tracked: { booking_id: string; status: string; failure_alerted_at: string | null } = {
      booking_id: 'booking-1', status: 'pending', failure_alerted_at: null,
    }
    payments.updateCancellationRefundStatus.mockImplementation(async (_bookingId, _id, nextStatus) => {
      tracked.status = nextStatus
      return { ...tracked, status: nextStatus }
    })
    payments.markCancellationRefundAlerted.mockImplementation(async () => {
      tracked.failure_alerted_at = '2099-01-01T00:00:00Z'
    })
    jest.mocked(stripe.refunds.list).mockImplementation(() => (async function* () {
      yield { ...refund, status }
    })() as never)

    const service = new PaymentService()
    const event = { ...refund, status } as unknown as Parameters<typeof service.processCancellationRefundWebhook>[0]
    await service.processCancellationRefundWebhook(event)
    await service.processCancellationRefundWebhook(event)
    expect(tracked.status).toBe(status)
    expect(await bookings.findById('booking-1')).toMatchObject({ status: 'cancelled' })
    expect(getPayment().status).toBe(status === 'succeeded' ? 'refunded' : 'pending')
    expect(sendCancellationRefundFailureAlert).toHaveBeenCalledTimes(status === 'failed' ? 1 : 0)
    if (status === 'failed') {
      expect(sendCancellationRefundFailureAlert).toHaveBeenCalledWith('booking-1', 're_current')
      expect(payments.recordRefundTotal).not.toHaveBeenCalled()
    }
    payments.getCancellationRefund.mockResolvedValue({
      stripe_refund_id: refund.id, amount_cents: refund.amount, status,
    })
    await expect(new BookingService().getBooking('booking-1', 'renter-1')).resolves.toMatchObject({
      status: 'cancelled', cancellation_refund_status: status,
    })
    await expect(cancel()).resolves.toMatchObject({ refundStatus: status })
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1)
  })

  it('reuses a tracked refund when the booking write needs to be retried', async () => {
    const { cancel, bookings, payments } = setup()
    bookings.update.mockRejectedValueOnce(new Error('Booking update failed'))
    await expect(cancel()).rejects.toThrow('Booking update failed')
    payments.getCancellationRefund.mockResolvedValue({
      stripe_refund_id: 're_current', amount_cents: 10000, status: 'pending',
    })
    await expect(cancel()).resolves.toMatchObject({
      booking: { status: 'cancelled' }, refundId: 're_current', refundStatus: 'pending',
    })
    expect(stripe.refunds.create).toHaveBeenCalledTimes(1)
  })

  it('ignores unsettled refunds when a charge.refunded event arrives early', async () => {
    const { payments } = setup()
    jest.mocked(stripe.refunds.list).mockImplementation(() => (async function* () {
      yield { id: 're_pending', amount: 10000, status: 'pending' }
    })() as never)

    await new PaymentService().processChargeRefundWebhook('ch_current', intentId)
    expect(payments.recordRefundTotal).not.toHaveBeenCalled()
  })

  it('recovers tracking from a failed refund webhook and retries an alert that could not be sent', async () => {
    const { payments } = setup()
    const service = new PaymentService()
    const refund = {
      id: 're_current', amount: 10000, status: 'failed',
      metadata: { cancellation_booking_id: 'booking-1' },
    } as unknown as Parameters<typeof service.processCancellationRefundWebhook>[0]
    payments.updateCancellationRefundStatus.mockResolvedValue({
      booking_id: 'booking-1', status: 'failed', failure_alerted_at: null,
    })
    jest.mocked(sendCancellationRefundFailureAlert).mockRejectedValueOnce(new Error('Resend unavailable'))

    await expect(service.processCancellationRefundWebhook(refund)).rejects.toThrow('Resend unavailable')
    expect(payments.trackCancellationRefund).toHaveBeenCalledWith('booking-1', 're_current', 'failed', 10000)
    expect(payments.markCancellationRefundAlerted).not.toHaveBeenCalled()
    await service.processCancellationRefundWebhook(refund)
    expect(payments.markCancellationRefundAlerted).toHaveBeenCalledWith('re_current')
  })

  it('records a settled Stripe Dashboard refund without creating a cancellation record', async () => {
    const { payments } = setup()
    const service = new PaymentService()
    const refund = {
      id: 're_manual', amount: 2500, status: 'succeeded', charge: 'ch_current', payment_intent: intentId,
    } as unknown as Parameters<typeof service.processCancellationRefundWebhook>[0]
    jest.mocked(stripe.refunds.list).mockImplementation(() => (async function* () {
      yield refund
    })() as never)

    await service.processCancellationRefundWebhook(refund)
    expect(payments.trackCancellationRefund).not.toHaveBeenCalled()
    expect(payments.recordRefundTotal).toHaveBeenCalledWith(intentId, 25)
  })

  it('refunds an already-confirmed legacy Checkout payment without a saved session ID', async () => {
    const { cancel, markPaid, bookings } = setup()
    const pendingBooking = await bookings.findById('booking-1')
    bookings.findById.mockResolvedValueOnce({ ...pendingBooking, status: 'confirmed' } as Booking)
    markPaid(intentId)
    ;(stripe.paymentIntents.retrieve as jest.Mock).mockResolvedValue({ ...succeededIntent, metadata: {} })
    ;(stripe.checkout.sessions.list as jest.Mock).mockResolvedValue({
      data: [{ id: sessionId, metadata: { booking_id: 'booking-1' } }],
    })

    await expect(cancel()).resolves.toMatchObject({ refundIssued: true, booking: { status: 'cancelled' } })
    expect(stripe.checkout.sessions.list).toHaveBeenCalledWith({ payment_intent: intentId, limit: 1 })
  })

  it('keeps the refund when the success webhook has already read the pending payment', async () => {
    const { cancel, bookings, payments, getPayment } = setup({ checkout: true })
    let resumeWebhook!: () => void
    let webhookReadPayment!: () => void
    const readPayment = new Promise<void>(resolve => { webhookReadPayment = resolve })
    payments.markPaidIfCurrent.mockImplementation(async () => {
      webhookReadPayment()
      await new Promise<void>(resolve => { resumeWebhook = resolve })
      return null
    })

    const webhook = new PaymentService().processPaymentSuccess(intentId, sessionId)
    await readPayment
    try {
      await expect(cancel()).resolves.toMatchObject({ refundIssued: true, booking: { status: 'cancelled' } })
    } finally {
      resumeWebhook()
      await webhook.catch(() => {})
    }

    await expect(webhook).resolves.toMatchObject({
      payment: { status: 'refunded' }, booking: { status: 'cancelled' },
    })
    expect(getPayment().refund_amount).toBe(100)
    expect(bookings.confirmIfCurrentPaymentPaid).not.toHaveBeenCalled()
    expect(BookingConfirmationEmailService.prototype.sendIfNeeded).not.toHaveBeenCalled()
  })

  it('still refunds when the webhook marks the payment paid before the refund is recorded', async () => {
    const { cancel, bookings, payments, markPaid, getPayment } = setup()
    let webhook: ReturnType<PaymentService['processPaymentSuccess']> | undefined
    payments.markPaidIfCurrent.mockImplementation(async (_payment, id) => markPaid(id))
    bookings.confirmIfCurrentPaymentPaid.mockImplementation(async id => bookings.findById(id))
    const recordRefund = payments.recordRefundTotal.getMockImplementation()!
    payments.recordRefundTotal.mockImplementation(async (...args) => {
      webhook = new PaymentService().processPaymentSuccess(intentId)
      await webhook
      return recordRefund(...args)
    })

    await expect(cancel()).resolves.toMatchObject({ refundIssued: true, booking: { status: 'cancelled' } })
    expect(webhook).toBeDefined()
    await expect(webhook).resolves.toMatchObject({ payment: { status: 'paid' }, booking: { status: 'cancelled' } })
    expect(getPayment().status).toBe('refunded')
    expect(BookingConfirmationEmailService.prototype.sendIfNeeded).not.toHaveBeenCalled()
  })

  it('leaves the booking cancellable when Stripe cannot verify payment', async () => {
    const { cancel, bookings } = setup()
    ;(stripe.paymentIntents.retrieve as jest.Mock).mockRejectedValue(new Error('Stripe unavailable'))

    await expect(cancel()).rejects.toThrow('Stripe unavailable')
    expect(bookings.update).not.toHaveBeenCalled()
    expect(stripe.refunds.create).not.toHaveBeenCalled()
  })

  it('cancels an unpaid booking after closing its payment attempt', async () => {
    const { cancel } = setup()
    ;(stripe.paymentIntents.retrieve as jest.Mock).mockResolvedValue({ ...succeededIntent, status: 'requires_payment_method' })
    ;(stripe.paymentIntents.cancel as jest.Mock).mockResolvedValue({ ...succeededIntent, status: 'canceled' })

    await expect(cancel()).resolves.toMatchObject({ refundIssued: false, booking: { status: 'cancelled' } })
    expect(stripe.paymentIntents.cancel).toHaveBeenCalledWith(intentId)
    expect(stripe.refunds.create).not.toHaveBeenCalled()
  })

  it('does not discard a payment that succeeds while its intent is being closed', async () => {
    const { cancel } = setup()
    ;(stripe.paymentIntents.retrieve as jest.Mock).mockResolvedValueOnce({ ...succeededIntent, status: 'requires_confirmation' })
    ;(stripe.paymentIntents.cancel as jest.Mock).mockRejectedValue(new Error('Already succeeded'))

    await expect(cancel()).resolves.toMatchObject({ refundIssued: true, booking: { status: 'cancelled' } })
  })

  it('refunds Checkout when payment succeeds while the session is being expired', async () => {
    const { cancel } = setup({ checkout: true })
    ;(stripe.checkout.sessions.retrieve as jest.Mock).mockResolvedValueOnce({
      id: sessionId, status: 'open', payment_status: 'unpaid', metadata: { booking_id: 'booking-1' },
    })
    ;(stripe.checkout.sessions.expire as jest.Mock).mockRejectedValue(new Error('Already completed'))

    await expect(cancel()).resolves.toMatchObject({ refundIssued: true, booking: { status: 'cancelled' } })
    expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith(sessionId)
  })

  it('reuses the refund key on a retry after Stripe cannot respond', async () => {
    const { cancel, bookings } = setup()
    ;(stripe.refunds.create as jest.Mock).mockRejectedValueOnce(new Error('Stripe connection lost'))

    await expect(cancel()).rejects.toThrow('Stripe connection lost')
    expect(bookings.update).not.toHaveBeenCalled()
    await expect(cancel()).resolves.toMatchObject({ refundIssued: true, booking: { status: 'cancelled' } })
    expect(jest.mocked(stripe.refunds.create).mock.calls[0]).toEqual(
      jest.mocked(stripe.refunds.create).mock.calls[1],
    )
  })

  it('keeps the refund idempotent when the booking update must be retried', async () => {
    const { cancel, bookings, payments } = setup()
    bookings.update.mockRejectedValueOnce(new Error('Booking update failed'))

    await expect(cancel()).rejects.toThrow('Booking update failed')
    expect(payments.recordRefundTotal).not.toHaveBeenCalled()
    await expect(cancel()).resolves.toMatchObject({ refundIssued: true, booking: { status: 'cancelled' } })
    expect(jest.mocked(stripe.refunds.create).mock.calls[0]).toEqual(
      jest.mocked(stripe.refunds.create).mock.calls[1],
    )
    expect(payments.recordRefundTotal).toHaveBeenCalledTimes(1)
  })

  it('does not cancel a booking while Stripe is still processing its payment', async () => {
    const { cancel, bookings } = setup()
    ;(stripe.paymentIntents.retrieve as jest.Mock).mockResolvedValue({ ...succeededIntent, status: 'processing' })

    await expect(cancel()).rejects.toMatchObject({ statusCode: 409 })
    expect(bookings.update).not.toHaveBeenCalled()
    expect(stripe.refunds.create).not.toHaveBeenCalled()
  })

  it('rejects a pending payment reference that belongs to another booking', async () => {
    const { cancel, bookings } = setup()
    ;(stripe.paymentIntents.retrieve as jest.Mock).mockResolvedValue({
      ...succeededIntent, metadata: { booking_id: 'other-booking' },
    })

    await expect(cancel()).rejects.toMatchObject({ statusCode: 409 })
    expect(bookings.update).not.toHaveBeenCalled()
    expect(stripe.refunds.create).not.toHaveBeenCalled()
  })

  it('preserves the renter’s refund cutoff even when Stripe has already collected payment', async () => {
    jest.useFakeTimers().setSystemTime(new Date('2099-11-27T23:00:00Z'))
    try {
      const { cancel } = setup()
      await expect(cancel()).resolves.toMatchObject({ refundIssued: false, booking: { status: 'cancelled' } })
      expect(stripe.refunds.create).not.toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
  })
})
