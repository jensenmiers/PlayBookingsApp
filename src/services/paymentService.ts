/**
 * Payment service with Stripe integration for one-time booking payments
 */

import { stripe } from '@/lib/stripe'
import { PaymentRepository } from '@/repositories/paymentRepository'
import { BookingRepository } from '@/repositories/bookingRepository'
import { createClient } from '@/lib/supabase/server'
import { resolveVenueBookingMode } from '@/lib/booking-mode'
import { badRequest, conflict, notFound } from '@/utils/errorHandling'
import type { Booking, Venue, Payment, CancellationRefundStatus } from '@/types'
import type Stripe from 'stripe'
import { sendCancellationRefundFailureAlert } from './cancellationRefundAlert'
import {
  BookingConfirmationEmailDataError,
  BookingConfirmationEmailDeliveryError,
  BookingConfirmationEmailService,
} from '@/services/bookingConfirmationEmailService'

export interface CheckoutSessionResult {
  url: string
  sessionId: string
  paymentId: string
}

export interface RefundResult {
  refundId: string
  amount: number
  status: CancellationRefundStatus
}

interface CancellationRefund {
  intentId: string
  sessionId?: string
  total: number
}

export interface PaymentIntentResult {
  clientSecret: string
  paymentId: string
  amount: number
}

export interface SetupIntentResult {
  clientSecret: string
  paymentId: string
  amount: number
  setupIntentId: string
}

export interface CapturePaymentResult {
  paymentId: string
  paymentIntentId: string
  amount: number
  status: 'paid' | 'failed'
}

function assertPaymentCanBeReplaced(payment: Payment | null) {
  if (payment?.status === 'paid') {
    throw badRequest('This booking has already been paid')
  }
  if (payment?.status === 'refunded' && (payment.refund_amount == null || payment.refund_amount < payment.amount)) {
    throw badRequest('The previous payment has not been fully refunded')
  }
}

// Refund totals belong to a Stripe intent, even when the booking reuses its payment row.
function paymentIntentFields(payment: Payment, intentId: string | null) {
  return {
    stripe_payment_intent_id: intentId,
    stripe_checkout_session_id: null,
    ...(payment.stripe_payment_intent_id !== intentId ? { refund_amount: null, refunded_at: null } : {}),
  }
}

export class PaymentService {
  private paymentRepo = new PaymentRepository()
  private bookingRepo = new BookingRepository()
  private bookingConfirmationEmailService = new BookingConfirmationEmailService()

  private async getVenueOrThrow(
    supabase: Awaited<ReturnType<typeof createClient>>,
    venueId: string
  ): Promise<Venue> {
    const { data: venue, error: venueError } = await supabase
      .from('venues')
      .select('*')
      .eq('id', venueId)
      .single()

    if (venueError || !venue) {
      throw notFound('Venue not found')
    }

    return venue as Venue
  }

  private async assertCanInitiatePayment(
    supabase: Awaited<ReturnType<typeof createClient>>,
    booking: Booking,
    venue: Venue,
    userId: string
  ): Promise<void> {
    if (booking.renter_id === userId || venue.owner_id === userId) {
      return
    }

    const { data: user } = await supabase
      .from('users')
      .select('is_admin')
      .eq('id', userId)
      .single()

    if (user?.is_admin) {
      return
    }

    throw badRequest('You do not have permission to pay for this booking')
  }

  /**
   * Check if a booking is ready for payment based on venue settings
   */
  isBookingReadyForPayment(booking: Booking, venue: Venue): boolean {
    const bookingMode = resolveVenueBookingMode(venue)

    if (bookingMode === 'request_to_book') {
      return false
    }

    // Instant booking without insurance requirement - ready immediately
    if (venue.instant_booking && !venue.insurance_required) {
      return true
    }

    // Instant booking with insurance - must be approved
    if (venue.instant_booking && venue.insurance_required) {
      return booking.insurance_approved
    }

    // Non-instant booking without insurance - ready after owner confirms (status check elsewhere)
    if (!venue.instant_booking && !venue.insurance_required) {
      return true
    }

    // Non-instant booking with insurance - must be approved
    if (!venue.instant_booking && venue.insurance_required) {
      return booking.insurance_approved
    }

    return false
  }

  private assertBookingReadyForPayment(booking: Booking, venue: Venue): void {
    if (this.isBookingReadyForPayment(booking, venue)) {
      return
    }

    if (
      resolveVenueBookingMode(venue) !== 'request_to_book'
      && venue.insurance_required
      && !booking.insurance_approved
    ) {
      throw badRequest('Insurance must be approved before payment')
    }

    throw badRequest('Booking is not ready for payment')
  }

  /**
   * Check if booking requires immediate payment (instant booking, no insurance)
   */
  requiresImmediatePayment(venue: Venue): boolean {
    return venue.instant_booking && !venue.insurance_required
  }

  private async openCheckout(payment: Payment | null) {
    if (!payment?.stripe_checkout_session_id || payment.status === 'refunded') return null
    const session = await stripe.checkout.sessions.retrieve(payment.stripe_checkout_session_id)
    if (session.status === 'expired') return null
    if (session.status === 'open' && session.url) return session
    // Completion may precede webhook delivery. Never issue another payment link.
    throw conflict('Checkout is processing. Refresh the booking before trying again.')
  }

  /**
   * Create a Stripe Checkout Session for a booking
   */
  async createCheckoutSession(
    bookingId: string,
    userId: string,
    baseUrl: string
  ): Promise<CheckoutSessionResult> {
    const supabase = await createClient()

    // Fetch booking
    const booking = await this.bookingRepo.findById(bookingId)
    if (!booking) {
      throw notFound('Booking not found')
    }

    const venue = await this.getVenueOrThrow(supabase, booking.venue_id)
    await this.assertCanInitiatePayment(supabase, booking, venue, userId)

    // Check booking status
    if (booking.status === 'cancelled') {
      throw badRequest('Cannot pay for a cancelled booking')
    }

    if (booking.status === 'completed') {
      throw badRequest('This booking is already completed')
    }

    // Check if already paid
    const existingPayment = await this.paymentRepo.findByBookingId(booking.id)
    assertPaymentCanBeReplaced(existingPayment)

    // Check if booking is ready for payment
    this.assertBookingReadyForPayment(booking, venue)

    // Calculate amounts (0% platform fee for MVP)
    const amount = booking.total_amount
    const platformFee = 0
    const venueOwnerAmount = amount

    const open = await this.openCheckout(existingPayment)
    if (open && existingPayment) {
      return { url: open.url!, sessionId: open.id, paymentId: existingPayment.id }
    }

    // Concurrent requests observing the same attempt must create the same session.
    const prior = existingPayment?.stripe_checkout_session_id ?? existingPayment?.stripe_payment_intent_id
      ?? existingPayment?.id ?? 'first'
    // Create Stripe Checkout Session
    const session = await stripe.checkout.sessions.create({
      mode: 'payment',
      payment_method_types: ['card'],
      line_items: [
        {
          price_data: {
            currency: 'usd',
            product_data: {
              name: `Booking at ${venue.name}`,
              description: `${booking.date} from ${booking.start_time} to ${booking.end_time}`,
            },
            unit_amount: Math.round(amount * 100), // Convert to cents
          },
          quantity: 1,
        },
      ],
      metadata: {
        booking_id: booking.id,
        venue_id: booking.venue_id,
        renter_id: booking.renter_id,
      },
      success_url: `${baseUrl}/booking/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/booking/cancelled?booking_id=${booking.id}`,
    }, { idempotencyKey: `checkout:${booking.id}:${prior}` })

    if (!session.url) throw conflict('Checkout is unavailable. Refresh the booking.')
    const intentId = typeof session.payment_intent === 'string'
      ? session.payment_intent
      : session.payment_intent?.id ?? null
    let payment: Payment
    if (existingPayment) {
      const updated = await this.paymentRepo.updateIfCurrent(existingPayment, {
        ...paymentIntentFields(existingPayment, intentId),
        stripe_checkout_session_id: session.id,
        status: 'pending',
      })
      if (!updated) throw conflict('Payment changed. Refresh the booking before trying again.')
      payment = updated
    } else {
      payment = await this.paymentRepo.create({
        booking_id: booking.id,
        renter_id: booking.renter_id,
        venue_id: booking.venue_id,
        amount,
        platform_fee: platformFee,
        venue_owner_amount: venueOwnerAmount,
        stripe_payment_intent_id: intentId,
        stripe_checkout_session_id: session.id,
        status: 'pending',
      })
    }

    return {
      url: session.url,
      sessionId: session.id,
      paymentId: payment.id,
    }
  }

  /**
   * Create a Stripe PaymentIntent for embedded payment flow
   */
  async createPaymentIntent(
    bookingId: string,
    userId: string
  ): Promise<PaymentIntentResult> {
    const supabase = await createClient()

    // Fetch booking
    const booking = await this.bookingRepo.findById(bookingId)
    if (!booking) {
      throw notFound('Booking not found')
    }

    const venue = await this.getVenueOrThrow(supabase, booking.venue_id)
    await this.assertCanInitiatePayment(supabase, booking, venue, userId)

    // Check booking status
    if (booking.status === 'cancelled') {
      throw badRequest('Cannot pay for a cancelled booking')
    }

    if (booking.status === 'completed') {
      throw badRequest('This booking is already completed')
    }

    // Check if already paid
    const existingPayment = await this.paymentRepo.findByBookingId(booking.id)
    assertPaymentCanBeReplaced(existingPayment)
    if (await this.openCheckout(existingPayment)) {
      throw conflict('Finish the open Checkout session before starting another payment.')
    }

    // Check if booking is ready for payment
    this.assertBookingReadyForPayment(booking, venue)

    // Calculate amounts (0% platform fee for MVP)
    const amount = booking.total_amount
    const platformFee = 0
    const venueOwnerAmount = amount

    const cents = Math.round(amount * 100)
    if (existingPayment?.status === 'pending' && existingPayment.stripe_payment_intent_id &&
        !existingPayment.stripe_checkout_session_id) {
      const intent = await stripe.paymentIntents.retrieve(existingPayment.stripe_payment_intent_id)
      if (intent.status !== 'canceled') {
        const payable = ['requires_payment_method', 'requires_confirmation', 'requires_action'].includes(intent.status)
        if (!payable || !intent.client_secret || intent.metadata.booking_id !== booking.id ||
            intent.amount !== cents || intent.currency !== 'usd') {
          throw conflict('Payment is already underway or has changed. Refresh the booking.')
        }
        return { clientSecret: intent.client_secret, paymentId: existingPayment.id, amount }
      }
    }

    // Two tabs can both arrive before the first intent has been stored.
    const prior = existingPayment?.stripe_payment_intent_id ?? existingPayment?.stripe_checkout_session_id
      ?? existingPayment?.id ?? 'first'
    // Create Stripe PaymentIntent with explicit payment methods
    // Card includes Apple Pay/Google Pay when detected by Stripe
    const paymentIntent = await stripe.paymentIntents.create({
      amount: cents,
      currency: 'usd',
      payment_method_types: ['card'],  // Includes Apple Pay/Google Pay when available
      metadata: {
        booking_id: booking.id,
        venue_id: booking.venue_id,
        renter_id: booking.renter_id,
      },
    }, { idempotencyKey: `embedded:${booking.id}:${prior}` })

    // Create or update payment record
    let payment: Payment
    if (existingPayment) {
      const updated = await this.paymentRepo.updateIfCurrent(existingPayment, {
        ...paymentIntentFields(existingPayment, paymentIntent.id),
        status: 'pending',
      })
      if (!updated) throw conflict('Payment changed. Refresh the booking before trying again.')
      payment = updated
    } else {
      payment = await this.paymentRepo.create({
        booking_id: booking.id,
        renter_id: booking.renter_id,
        venue_id: booking.venue_id,
        amount,
        platform_fee: platformFee,
        venue_owner_amount: venueOwnerAmount,
        stripe_payment_intent_id: paymentIntent.id,
        status: 'pending',
      })
    }

    return {
      clientSecret: paymentIntent.client_secret!,
      paymentId: payment.id,
      amount,
    }
  }

  /**
   * Create a Stripe SetupIntent for deferred payment (card on file)
   * Used for bookings that require approval before charging
   */
  async createSetupIntent(
    bookingId: string,
    userId: string
  ): Promise<SetupIntentResult> {
    const supabase = await createClient()

    // Fetch booking
    const booking = await this.bookingRepo.findById(bookingId)
    if (!booking) {
      throw notFound('Booking not found')
    }

    const venue = await this.getVenueOrThrow(supabase, booking.venue_id)
    await this.assertCanInitiatePayment(supabase, booking, venue, userId)

    // Check booking status
    if (booking.status === 'cancelled') {
      throw badRequest('Cannot authorize payment for a cancelled booking')
    }

    if (booking.status === 'completed') {
      throw badRequest('This booking is already completed')
    }

    // Check if already paid or authorized
    const existingPayment = await this.paymentRepo.findByBookingId(bookingId)
    assertPaymentCanBeReplaced(existingPayment)
    if (await this.openCheckout(existingPayment)) {
      throw conflict('Finish the open Checkout session before starting another payment.')
    }
    if (existingPayment?.status === 'authorized') {
      throw badRequest('Payment has already been authorized for this booking')
    }

    // Check if booking is ready for deferred payment authorization
    this.assertBookingReadyForPayment(booking, venue)

    // Calculate amounts (0% platform fee for MVP)
    const amount = booking.total_amount
    const platformFee = 0
    const venueOwnerAmount = amount

    // Create Stripe SetupIntent - this authorizes the card without charging
    // Card includes Apple Pay/Google Pay when detected by Stripe
    const setupIntent = await stripe.setupIntents.create({
      payment_method_types: ['card'],  // Includes Apple Pay/Google Pay when available
      metadata: {
        booking_id: bookingId,
        venue_id: booking.venue_id,
        renter_id: booking.renter_id,
        amount: Math.round(amount * 100).toString(), // Store amount in cents for later capture
      },
    })

    // Create or update payment record with authorized status
    let payment: Payment
    if (existingPayment) {
      const updated = await this.paymentRepo.updateIfCurrent(existingPayment, {
        ...paymentIntentFields(existingPayment, null),
        stripe_setup_intent_id: setupIntent.id,
        status: 'authorized',
      })
      if (!updated) throw conflict('Payment changed. Refresh the booking before trying again.')
      payment = updated
    } else {
      payment = await this.paymentRepo.create({
        booking_id: bookingId,
        renter_id: booking.renter_id,
        venue_id: booking.venue_id,
        amount,
        platform_fee: platformFee,
        venue_owner_amount: venueOwnerAmount,
        stripe_setup_intent_id: setupIntent.id,
        status: 'authorized',
      })
    }

    return {
      clientSecret: setupIntent.client_secret!,
      paymentId: payment.id,
      amount,
      setupIntentId: setupIntent.id,
    }
  }

  /**
   * Capture payment for an authorized booking (charge the card on file)
   * Called after owner approval or insurance approval
   */
  async capturePayment(
    bookingId: string,
    initiatorId: string
  ): Promise<CapturePaymentResult> {
    // Find the payment with setup intent
    const payment = await this.paymentRepo.findByBookingId(bookingId)
    if (!payment) {
      throw notFound('No payment found for this booking')
    }

    if (payment.status === 'paid') {
      throw badRequest('This booking has already been paid')
    }

    if (payment.status !== 'authorized') {
      throw badRequest('Payment must be authorized before capturing')
    }

    if (!payment.stripe_setup_intent_id) {
      throw badRequest('No setup intent found for this payment')
    }

    // Get the setup intent to retrieve the payment method
    const setupIntent = await stripe.setupIntents.retrieve(payment.stripe_setup_intent_id)
    if (!setupIntent.payment_method) {
      throw badRequest('No payment method found for this setup intent')
    }

    // Fetch booking for metadata and terminal-state checks
    const booking = await this.bookingRepo.findById(bookingId)
    if (!booking) {
      throw notFound('Booking not found')
    }

    if (booking.status === 'cancelled') {
      throw badRequest('Cannot capture payment for a cancelled booking')
    }

    if (booking.status === 'completed') {
      throw badRequest('Cannot capture payment for a completed booking')
    }

    // Create and confirm a PaymentIntent using the saved payment method
    const paymentIntent = await stripe.paymentIntents.create({
      amount: Math.round(payment.amount * 100), // Convert to cents
      currency: 'usd',
      payment_method: setupIntent.payment_method as string,
      confirm: true,
      off_session: true, // Charging without customer present
      metadata: {
        booking_id: bookingId,
        venue_id: payment.venue_id,
        renter_id: payment.renter_id,
        captured_by: initiatorId,
      },
    })

    if (paymentIntent.status === 'succeeded') {
      // Update payment record
      const updatedPayment = await this.paymentRepo.update(payment.id, {
        ...paymentIntentFields(payment, paymentIntent.id),
        status: 'paid',
        paid_at: new Date().toISOString(),
      })

      const reconciledBooking = await this.bookingRepo.confirmIfCurrentPaymentPaid(
        bookingId, updatedPayment.id, paymentIntent.id
      )
      if (reconciledBooking?.status === 'confirmed') {
        try {
          await this.bookingConfirmationEmailService.sendIfNeeded(bookingId)
        } catch (error) {
          // Stripe also emits payment_intent.succeeded and will retry the tracked
          // notification without changing the successful capture result.
          console.error('Booking confirmation email failed after payment capture', error)
        }
      }

      return {
        paymentId: updatedPayment.id,
        paymentIntentId: paymentIntent.id,
        amount: payment.amount,
        status: 'paid',
      }
    } else {
      // Payment failed
      await this.paymentRepo.update(payment.id, {
        ...paymentIntentFields(payment, paymentIntent.id),
        status: 'failed',
      })

      return {
        paymentId: payment.id,
        paymentIntentId: paymentIntent.id,
        amount: payment.amount,
        status: 'failed',
      }
    }
  }

  /**
   * Cancel an authorized payment (release the card hold)
   */
  async cancelSetupIntent(bookingId: string): Promise<void> {
    const payment = await this.paymentRepo.findByBookingId(bookingId)
    if (!payment) {
      return // No payment to cancel
    }

    // Only cancel if authorized (not yet charged)
    if (payment.status !== 'authorized') {
      return
    }

    if (payment.stripe_setup_intent_id) {
      try {
        await stripe.setupIntents.cancel(payment.stripe_setup_intent_id)
      } catch {
        // Setup intent may already be cancelled or expired, continue with cleanup
      }
    }

    // Update payment status to failed/cancelled
    await this.paymentRepo.update(payment.id, {
      status: 'failed',
    })
  }

  /**
   * Process successful payment (called from webhook)
   */
  async processPaymentSuccess(
    paymentIntentId: string,
    checkoutSessionId?: string
  ): Promise<{ payment: Payment; booking: Booking }> {
    let payment = await this.paymentRepo.findByStripePaymentIntentId(paymentIntentId)
    if (!payment && checkoutSessionId) {
      payment = await this.paymentRepo.findByCheckoutSessionId(checkoutSessionId)
    }

    if (
      !payment ||
      (payment.stripe_payment_intent_id && payment.stripe_payment_intent_id !== paymentIntentId) ||
      (checkoutSessionId && payment.stripe_checkout_session_id && payment.stripe_checkout_session_id !== checkoutSessionId)
    ) {
      throw notFound('Payment not found for this transaction')
    }

    if (payment.status !== 'paid' && payment.status !== 'refunded') {
      const updated = await this.paymentRepo.markPaidIfCurrent(payment, paymentIntentId)
      // A concurrent delivery may have paid, refunded or replaced this intent.
      const current = updated ?? await this.paymentRepo.findByStripePaymentIntentId(paymentIntentId)
      if (!current || current.id !== payment.id || (current.status !== 'paid' && current.status !== 'refunded')) {
        throw new Error('Payment changed while processing Stripe success')
      }
      payment = current
    }

    // The database locks and verifies the paid intent before confirming. A
    // refund can win even after markPaidIfCurrent has returned successfully.
    const booking = payment.status === 'paid'
      ? await this.bookingRepo.confirmIfCurrentPaymentPaid(payment.booking_id, payment.id, paymentIntentId)
      : null
    if (!booking) {
      const current = payment.status === 'refunded'
        ? payment
        : await this.paymentRepo.findByStripePaymentIntentId(paymentIntentId)
      const existingBooking = await this.bookingRepo.findForPaymentWebhook(payment.booking_id)
      if (!existingBooking) {
        throw new BookingConfirmationEmailDataError(`Booking not found for paid payment ${payment.id}`)
      }
      if (!current || current.id !== payment.id || current.status !== 'refunded') {
        throw new Error('Payment changed before booking confirmation')
      }
      return { payment: current, booking: existingBooking }
    }

    if (booking.status === 'confirmed') {
      const emailResult = await this.bookingConfirmationEmailService.sendIfNeeded(
        payment.booking_id
      )
      if (emailResult.status === 'not_confirmed') {
        throw new BookingConfirmationEmailDeliveryError(
          `Confirmed booking ${payment.booking_id} was not ready for email delivery`
        )
      }
    }

    return { payment, booking }
  }

  // Resolve the current attempt before changing the booking. A Stripe payment
  // can succeed while the local payment and booking are both still pending.
  async prepareCancellationRefund(bookingId: string): Promise<CancellationRefund | null> {
    const payment = await this.paymentRepo.findByBookingId(bookingId)
    if (!payment || payment.status === 'refunded') return null

    const intentId = payment.stripe_payment_intent_id
    const sessionId = payment.stripe_checkout_session_id
    if (sessionId) {
      let session = await stripe.checkout.sessions.retrieve(sessionId)
      if (session.metadata?.booking_id !== bookingId) {
        throw conflict('Checkout does not match this booking')
      }
      if (session.status === 'open') {
        // Checkout may complete between reading and expiring the session.
        session = await stripe.checkout.sessions.expire(sessionId)
          .catch(() => stripe.checkout.sessions.retrieve(sessionId))
      }
      if (session.status === 'expired') return null
      if (session.payment_status === 'paid') {
        const paidIntent = typeof session.payment_intent === 'string'
          ? session.payment_intent
          : session.payment_intent?.id
        if (paidIntent && (!intentId || intentId === paidIntent) && session.amount_total != null) {
          return { intentId: paidIntent, sessionId, total: session.amount_total / 100 }
        }
      }
      throw conflict('Checkout is still being resolved. Try cancelling again shortly.')
    }

    if (!intentId) {
      if (payment.status === 'paid') throw badRequest('No Stripe payment found for this booking')
      return null
    }
    let intent = await stripe.paymentIntents.retrieve(intentId)
    let stripeBookingId = intent.metadata.booking_id
    if (!stripeBookingId && intent.status === 'succeeded') {
      // Older Checkout payments can have an intent ID without a saved session ID.
      const sessions = await stripe.checkout.sessions.list({ payment_intent: intentId, limit: 1 })
      stripeBookingId = sessions.data[0]?.metadata?.booking_id ?? ''
    }
    if (stripeBookingId !== bookingId) {
      throw conflict('Payment does not match this booking')
    }
    if (!['succeeded', 'canceled', 'processing'].includes(intent.status)) {
      // If payment wins the race against cancellation, refund the resulting charge.
      intent = await stripe.paymentIntents.cancel(intentId)
        .catch(() => stripe.paymentIntents.retrieve(intentId))
    }
    if (intent.status === 'succeeded') return { intentId, total: intent.amount_received / 100 }
    if (intent.status === 'canceled') return null
    throw conflict('Payment is still being resolved. Try cancelling again shortly.')
  }

  async processRefund(bookingId: string, { intentId }: CancellationRefund): Promise<RefundResult> {
    const refund = await stripe.refunds.create({
      payment_intent: intentId,
      reason: 'requested_by_customer',
      metadata: { cancellation_booking_id: bookingId },
    }, { idempotencyKey: `booking-cancellation:${intentId}` })

    if (refund.status !== 'succeeded' && refund.status !== 'pending') {
      throw new Error('Stripe could not accept the booking refund')
    }

    await this.paymentRepo.trackCancellationRefund(bookingId, refund.id, refund.status, refund.amount)

    return {
      refundId: refund.id,
      amount: refund.amount / 100,
      status: refund.status,
    }
  }

  async recordCancellationRefund({ intentId, sessionId, total }: CancellationRefund): Promise<void> {
    // A webhook may have bound the Checkout intent or recorded the refund first.
    if (!await this.paymentRepo.recordRefundTotal(intentId, total, sessionId)) {
      throw new Error('Could not record the refund for this booking payment')
    }
  }

  async getCancellationRefund(bookingId: string): Promise<RefundResult | null> {
    const refund = await this.paymentRepo.getCancellationRefund(bookingId)
    if (!refund) return null
    return { refundId: refund.stripe_refund_id, amount: refund.amount_cents / 100, status: refund.status }
  }

  async processCancellationRefundWebhook(refund: Stripe.Refund): Promise<void> {
    const bookingId = refund.metadata?.cancellation_booking_id
    const status = refund.status === 'canceled' ? 'failed' : refund.status
    if (status !== 'pending' && status !== 'succeeded' && status !== 'failed') return

    if (bookingId) {
      // App-written metadata lets the signed event recover tracking if it
      // beats the cancellation request or the request's database write fails.
      await this.paymentRepo.trackCancellationRefund(bookingId, refund.id, status, refund.amount)
      if (status === 'pending') return

      const tracked = await this.paymentRepo.updateCancellationRefundStatus(bookingId, refund.id, status)
      if (!tracked) throw new Error('Unmatched Stripe cancellation refund')
      if (tracked.status === 'failed') {
        if (!tracked.failure_alerted_at) {
          await sendCancellationRefundFailureAlert(bookingId, refund.id)
          await this.paymentRepo.markCancellationRefundAlerted(refund.id)
        }
        return
      }
    }

    if (status === 'succeeded') {
      const chargeId = typeof refund.charge === 'string' ? refund.charge : refund.charge?.id
      const intentId = typeof refund.payment_intent === 'string' ? refund.payment_intent : refund.payment_intent?.id
      if (!chargeId || !intentId) return
      await this.processChargeRefundWebhook(chargeId, intentId)
    }
  }

  async processChargeRefundWebhook(chargeId: string, paymentIntentId: string): Promise<void> {
    // Stripe can create a refund before it settles. Count only successful
    // refunds, including earlier partial refunds on the same charge.
    let total = 0
    for await (const refund of stripe.refunds.list({ charge: chargeId })) {
      if (refund.status === 'succeeded') total += refund.amount
    }
    if (total > 0) await this.processRefundWebhook(paymentIntentId, total)
  }

  // Stripe's charge.amount_refunded is the cumulative total in cents.
  async processRefundWebhook(paymentIntentId: string, totalRefundedCents: number): Promise<void> {
    const total = totalRefundedCents / 100
    if (await this.paymentRepo.recordRefundTotal(paymentIntentId, total)) return

    const sessions = await stripe.checkout.sessions.list({ payment_intent: paymentIntentId, limit: 1 })
    const sessionId = sessions.data[0]?.id
    if (sessionId && await this.paymentRepo.recordRefundTotal(paymentIntentId, total, sessionId)) return

    // Returning a non-2xx response lets Stripe retry after a concurrent binding.
    throw new Error('Unmatched refund for Stripe payment intent')
  }

  /**
   * Get payment for a booking
   */
  async getPaymentByBookingId(bookingId: string): Promise<Payment | null> {
    return this.paymentRepo.findByBookingId(bookingId)
  }
}
