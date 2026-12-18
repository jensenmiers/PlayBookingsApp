/**
 * Unit tests for PaymentService.processPaymentSuccess
 * Tests the updated signature with optional checkoutSessionId
 */

import { PaymentService } from '../paymentService'
import { stripe } from '@/lib/stripe'
import { PaymentRepository } from '@/repositories/paymentRepository'
import { BookingRepository } from '@/repositories/bookingRepository'
import { BookingConfirmationEmailDeliveryError } from '@/services/bookingConfirmationEmailService'
import type { Booking, Payment } from '@/types'

// Mock dependencies
jest.mock('@/lib/stripe', () => ({
  stripe: {
    paymentIntents: { create: jest.fn() },
    checkout: { sessions: { create: jest.fn(), retrieve: jest.fn() } },
    refunds: { create: jest.fn() },
  },
}))

jest.mock('@/repositories/paymentRepository')
jest.mock('@/repositories/bookingRepository')
jest.mock('@/lib/supabase/server', () => ({
  createClient: jest.fn(() => ({
    from: jest.fn(() => ({
      select: jest.fn(() => ({
        eq: jest.fn(() => ({
          single: jest.fn(() => ({ data: null, error: null })),
        })),
      })),
    })),
  })),
}))

describe('PaymentService.processPaymentSuccess', () => {
  let paymentService: PaymentService
  let mockPaymentRepo: jest.Mocked<PaymentRepository>
  let mockBookingRepo: jest.Mocked<BookingRepository>
  let mockBookingConfirmationEmailService: {
    sendIfNeeded: jest.Mock
  }

  const createPayment = (overrides: Partial<Payment> = {}): Payment => ({
    id: 'payment-123',
    booking_id: 'booking-123',
    renter_id: 'user-123',
    venue_id: 'venue-123',
    amount: 100,
    platform_fee: 0,
    venue_owner_amount: 100,
    status: 'pending',
    stripe_payment_intent_id: 'pi_test_123',
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
    ...overrides,
  })

  const createBooking = (overrides: Partial<Booking> = {}): Booking => ({
    id: 'booking-123',
    venue_id: 'venue-123',
    renter_id: 'user-123',
    date: '2025-06-15',
    start_time: '10:00:00',
    end_time: '12:00:00',
    status: 'confirmed',
    total_amount: 100,
    insurance_approved: true,
    insurance_required: false,
    recurring_type: 'none',
    created_at: '2025-01-01T00:00:00Z',
    updated_at: '2025-01-01T00:00:00Z',
    ...overrides,
  })

  beforeEach(() => {
    jest.clearAllMocks()

    paymentService = new PaymentService()
    mockPaymentRepo = (paymentService as unknown as { paymentRepo: jest.Mocked<PaymentRepository> }).paymentRepo
    mockBookingRepo = (paymentService as unknown as { bookingRepo: jest.Mocked<BookingRepository> }).bookingRepo
    mockBookingConfirmationEmailService = {
      sendIfNeeded: jest.fn().mockResolvedValue({ status: 'sent', emailId: 'email-123' }),
    }
    ;(paymentService as unknown as {
      bookingConfirmationEmailService: typeof mockBookingConfirmationEmailService
    }).bookingConfirmationEmailService = mockBookingConfirmationEmailService
  })

  it('should find payment by paymentIntentId and update to paid, booking to confirmed', async () => {
    const payment = createPayment({ status: 'pending' })
    const updatedPayment = createPayment({ status: 'paid' })
    const confirmedBooking = createBooking({ status: 'confirmed' })

    mockPaymentRepo.findByStripePaymentIntentId = jest.fn().mockResolvedValue(payment)
    mockPaymentRepo.markPaidIfCurrent = jest.fn().mockResolvedValue(updatedPayment)
    mockBookingRepo.findForPaymentWebhook = jest.fn().mockResolvedValue(
      createBooking({ status: 'pending' })
    )
    mockBookingRepo.confirmIfCurrentPaymentPaid = jest.fn().mockResolvedValue(confirmedBooking)

    const result = await paymentService.processPaymentSuccess('pi_test_123')

    expect(result.payment).toEqual(updatedPayment)
    expect(result.booking).toEqual(confirmedBooking)

    expect(mockPaymentRepo.markPaidIfCurrent).toHaveBeenCalledWith(payment, 'pi_test_123')

    expect(mockBookingRepo.confirmIfCurrentPaymentPaid).toHaveBeenCalledWith('booking-123', 'payment-123', 'pi_test_123')
    expect(mockBookingConfirmationEmailService.sendIfNeeded).toHaveBeenCalledWith('booking-123')
  })

  it('binds an unassigned intent only to the current Checkout session', async () => {
    const payment = createPayment({ stripe_payment_intent_id: undefined, stripe_checkout_session_id: 'cs_current' })
    const paid = createPayment({ status: 'paid', stripe_checkout_session_id: 'cs_current' })
    mockPaymentRepo.findByStripePaymentIntentId.mockResolvedValue(null)
    mockPaymentRepo.findByCheckoutSessionId.mockResolvedValue(payment)
    mockPaymentRepo.markPaidIfCurrent.mockResolvedValue(paid)
    mockBookingRepo.confirmIfCurrentPaymentPaid.mockResolvedValue(createBooking())

    const result = await paymentService.processPaymentSuccess('pi_test_123', 'cs_current')

    expect(mockPaymentRepo.findByCheckoutSessionId).toHaveBeenCalledWith('cs_current')
    expect(mockPaymentRepo.markPaidIfCurrent).toHaveBeenCalledWith(payment, 'pi_test_123')
    expect(result.payment).toEqual(paid)
  })

  it('rejects delayed Checkout success for A after B replaced it on the same booking', async () => {
    mockPaymentRepo.findByStripePaymentIntentId.mockResolvedValue(null)
    mockPaymentRepo.findByCheckoutSessionId.mockResolvedValue(null)
    mockPaymentRepo.findByBookingId.mockResolvedValue(createPayment({ stripe_payment_intent_id: 'pi_B' }))
    ;(stripe.checkout.sessions.retrieve as jest.Mock).mockResolvedValue({ metadata: { booking_id: 'booking-123' } })

    await expect(paymentService.processPaymentSuccess('pi_A', 'cs_A')).rejects.toMatchObject({ statusCode: 404 })
    expect(mockPaymentRepo.findByBookingId).not.toHaveBeenCalled()
    expect(mockPaymentRepo.markPaidIfCurrent).not.toHaveBeenCalled()
    expect(mockBookingRepo.confirmIfCurrentPaymentPaid).not.toHaveBeenCalled()
    expect(mockBookingConfirmationEmailService.sendIfNeeded).not.toHaveBeenCalled()
  })

  it('rejects a session already linked to another intent', async () => {
    mockPaymentRepo.findByStripePaymentIntentId.mockResolvedValue(null)
    mockPaymentRepo.findByCheckoutSessionId.mockResolvedValue(createPayment({
      stripe_checkout_session_id: 'cs_current', stripe_payment_intent_id: 'pi_B',
    }))

    await expect(paymentService.processPaymentSuccess('pi_A', 'cs_current')).rejects.toMatchObject({ statusCode: 404 })
    expect(mockPaymentRepo.markPaidIfCurrent).not.toHaveBeenCalled()
  })

  it('skips confirmation and email if a refund commits after the paid write', async () => {
    const refunded = createPayment({ status: 'refunded', refund_amount: 100 })
    mockPaymentRepo.findByStripePaymentIntentId.mockResolvedValueOnce(createPayment()).mockResolvedValueOnce(refunded)
    mockPaymentRepo.markPaidIfCurrent.mockResolvedValue(createPayment({ status: 'paid' }))
    mockBookingRepo.findForPaymentWebhook.mockResolvedValue(createBooking({ status: 'pending' }))
    mockBookingRepo.confirmIfCurrentPaymentPaid.mockResolvedValue(null)

    const result = await paymentService.processPaymentSuccess('pi_test_123')

    expect(result.payment).toEqual(refunded)
    expect(result.booking.status).toBe('pending')
    expect(mockBookingConfirmationEmailService.sendIfNeeded).not.toHaveBeenCalled()
  })

  it('rereads a refund that wins the race with success without confirming or emailing', async () => {
    const pending = createPayment()
    const refunded = createPayment({ status: 'refunded', refund_amount: 100 })
    mockPaymentRepo.findByStripePaymentIntentId.mockResolvedValueOnce(pending).mockResolvedValueOnce(refunded)
    mockPaymentRepo.markPaidIfCurrent.mockResolvedValue(null)
    mockBookingRepo.findForPaymentWebhook.mockResolvedValue(createBooking({ status: 'pending' }))

    const result = await paymentService.processPaymentSuccess('pi_test_123')

    expect(result.payment).toEqual(refunded)
    expect(mockPaymentRepo.markPaidIfCurrent).toHaveBeenCalledWith(pending, 'pi_test_123')
    expect(mockBookingRepo.confirmIfCurrentPaymentPaid).not.toHaveBeenCalled()
    expect(mockBookingConfirmationEmailService.sendIfNeeded).not.toHaveBeenCalled()
  })

  it('should NOT call stripe.checkout.sessions.retrieve when checkoutSessionId is omitted', async () => {
    const payment = createPayment({ status: 'pending' })
    const updatedPayment = createPayment({ status: 'paid' })
    const confirmedBooking = createBooking({ status: 'confirmed' })

    mockPaymentRepo.findByStripePaymentIntentId = jest.fn().mockResolvedValue(payment)
    mockPaymentRepo.markPaidIfCurrent = jest.fn().mockResolvedValue(updatedPayment)
    mockBookingRepo.findForPaymentWebhook = jest.fn().mockResolvedValue(
      createBooking({ status: 'pending' })
    )
    mockBookingRepo.confirmIfCurrentPaymentPaid = jest.fn().mockResolvedValue(confirmedBooking)

    await paymentService.processPaymentSuccess('pi_test_123')

    expect(stripe.checkout.sessions.retrieve).not.toHaveBeenCalled()
  })

  it('preserves a refund when success is replayed for the same intent', async () => {
    const payment = createPayment({ status: 'refunded', refund_amount: 100 })
    mockPaymentRepo.findByStripePaymentIntentId.mockResolvedValue(payment)
    mockBookingRepo.findForPaymentWebhook.mockResolvedValue(createBooking())

    const result = await paymentService.processPaymentSuccess('pi_test_123')

    expect(mockPaymentRepo.markPaidIfCurrent).not.toHaveBeenCalled()
    expect(result.payment).toEqual(payment)
    expect(mockBookingConfirmationEmailService.sendIfNeeded).not.toHaveBeenCalled()
  })

  it('should return existing payment/booking when already paid (idempotency)', async () => {
    const paidPayment = createPayment({ status: 'paid' })
    const confirmedBooking = createBooking({ status: 'confirmed' })

    mockPaymentRepo.findByStripePaymentIntentId = jest.fn().mockResolvedValue(paidPayment)
    mockBookingRepo.confirmIfCurrentPaymentPaid = jest.fn().mockResolvedValue(confirmedBooking)

    const result = await paymentService.processPaymentSuccess('pi_test_123')

    expect(result.payment).toEqual(paidPayment)
    expect(result.booking).toEqual(confirmedBooking)

    // Should NOT update anything
    expect(mockPaymentRepo.markPaidIfCurrent).not.toHaveBeenCalled()
    expect(mockBookingRepo.confirmIfCurrentPaymentPaid).toHaveBeenCalledWith('booking-123', 'payment-123', 'pi_test_123')
    expect(mockBookingConfirmationEmailService.sendIfNeeded).toHaveBeenCalledWith('booking-123')
  })

  it('reconciles an already-paid payment whose booking is still pending', async () => {
    const paidPayment = createPayment({ status: 'paid' })
    const pendingBooking = createBooking({ status: 'pending' })
    const confirmedBooking = createBooking({ status: 'confirmed' })

    mockPaymentRepo.findByStripePaymentIntentId = jest.fn().mockResolvedValue(paidPayment)
    mockBookingRepo.findForPaymentWebhook = jest.fn().mockResolvedValue(pendingBooking)
    mockBookingRepo.confirmIfCurrentPaymentPaid = jest.fn().mockResolvedValue(confirmedBooking)

    const result = await paymentService.processPaymentSuccess('pi_test_123')

    expect(result).toEqual({
      payment: paidPayment,
      booking: confirmedBooking,
    })
    expect(mockBookingRepo.confirmIfCurrentPaymentPaid).toHaveBeenCalledWith('booking-123', 'payment-123', 'pi_test_123')
    expect(mockBookingConfirmationEmailService.sendIfNeeded).toHaveBeenCalledWith(
      'booking-123'
    )
  })

  it('does not re-confirm or email a cancelled booking after late payment success', async () => {
    const payment = createPayment({ status: 'pending' })
    const paidPayment = createPayment({ status: 'paid' })
    const cancelledBooking = createBooking({ status: 'cancelled' })

    mockPaymentRepo.findByStripePaymentIntentId = jest.fn().mockResolvedValue(payment)
    mockPaymentRepo.markPaidIfCurrent = jest.fn().mockResolvedValue(paidPayment)
    mockBookingRepo.confirmIfCurrentPaymentPaid = jest.fn().mockResolvedValue(cancelledBooking)

    const result = await paymentService.processPaymentSuccess('pi_test_123')

    expect(result).toEqual({
      payment: paidPayment,
      booking: cancelledBooking,
    })
    expect(mockBookingRepo.confirmIfCurrentPaymentPaid).toHaveBeenCalledWith('booking-123', 'payment-123', 'pi_test_123')
    expect(mockBookingConfirmationEmailService.sendIfNeeded).not.toHaveBeenCalled()
  })

  it('retries when a confirmed booking unexpectedly reads as not confirmed', async () => {
    const paidPayment = createPayment({ status: 'paid' })
    const confirmedBooking = createBooking({ status: 'confirmed' })

    mockPaymentRepo.findByStripePaymentIntentId = jest.fn().mockResolvedValue(paidPayment)
    mockBookingRepo.confirmIfCurrentPaymentPaid = jest.fn().mockResolvedValue(confirmedBooking)
    mockBookingConfirmationEmailService.sendIfNeeded.mockResolvedValue({
      status: 'not_confirmed',
    })

    await expect(
      paymentService.processPaymentSuccess('pi_test_123')
    ).rejects.toBeInstanceOf(BookingConfirmationEmailDeliveryError)
  })

  it('propagates email failure after confirming the paid booking so Stripe can retry', async () => {
    const payment = createPayment({ status: 'pending' })
    const updatedPayment = createPayment({ status: 'paid' })
    const confirmedBooking = createBooking({ status: 'confirmed' })

    mockPaymentRepo.findByStripePaymentIntentId = jest.fn().mockResolvedValue(payment)
    mockPaymentRepo.markPaidIfCurrent = jest.fn().mockResolvedValue(updatedPayment)
    mockBookingRepo.findForPaymentWebhook = jest.fn().mockResolvedValue(
      createBooking({ status: 'pending' })
    )
    mockBookingRepo.confirmIfCurrentPaymentPaid = jest.fn().mockResolvedValue(confirmedBooking)
    mockBookingConfirmationEmailService.sendIfNeeded.mockRejectedValue(
      new Error('Resend unavailable')
    )

    await expect(
      paymentService.processPaymentSuccess('pi_test_123')
    ).rejects.toThrow('Resend unavailable')

    expect(mockPaymentRepo.markPaidIfCurrent).toHaveBeenCalled()
    expect(mockBookingRepo.confirmIfCurrentPaymentPaid).toHaveBeenCalledWith('booking-123', 'payment-123', 'pi_test_123')
  })

  it('should throw "Payment not found" when neither lookup finds a payment', async () => {
    mockPaymentRepo.findByStripePaymentIntentId = jest.fn().mockResolvedValue(null)

    await expect(
      paymentService.processPaymentSuccess('pi_nonexistent')
    ).rejects.toMatchObject({
      message: 'Payment not found for this transaction',
      statusCode: 404,
    })

    // No checkout session fallback since no checkoutSessionId provided
    expect(stripe.checkout.sessions.retrieve).not.toHaveBeenCalled()
  })

  it('should throw "Payment not found" when checkout session fallback also fails', async () => {
    mockPaymentRepo.findByStripePaymentIntentId = jest.fn().mockResolvedValue(null)
    mockPaymentRepo.findByCheckoutSessionId.mockResolvedValue(null)

    await expect(
      paymentService.processPaymentSuccess('pi_nonexistent', 'cs_session_123')
    ).rejects.toMatchObject({
      message: 'Payment not found for this transaction',
      statusCode: 404,
    })
  })
})
