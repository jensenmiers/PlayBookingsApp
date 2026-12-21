import { createAdminClient } from '@/lib/supabase/admin'
import { resolveVenueBookingMode } from '@/lib/booking-mode'
import { formatBookingTimeRange } from '@/emails/booking-confirmation-email'
import { isPastBookingStart } from '@/utils/dateHelpers'
import { badRequest, conflict, notFound } from '@/utils/errorHandling'
import type { Booking } from '@/types'
import type { DeclineCategory } from '@/types/api'
import { BookingConfirmationEmailService } from './bookingConfirmationEmailService'
import { BookingRequestEmailService } from './bookingRequestEmailService'

/**
 * Super-admin answers to request-to-book requests, which are confirmed offline.
 * Confirm sets the booking to `confirmed`; decline sets it to `cancelled` and keeps
 * the reason in audit_logs. Confirm is refused when the time overlaps a booking that is
 * already confirmed. Cancelling a confirmed booking requires explicit intent,
 * a future start and no active payments.
 */

type Decision = 'confirm' | 'decline' | 'cancel'

interface DecisionInput {
  venueId: string
  bookingId: string
  adminUserId: string
}

export interface BookingRequestDecisionResult {
  booking: Booking
  previousStatus: Booking['status']
  emailSent: boolean
  /** Whole minutes from request to answer; null when a confirmed booking is cancelled. */
  answerMinutes: number | null
}

interface BookingRequestServiceDependencies {
  adminClient?: () => ReturnType<typeof createAdminClient>
  confirmationEmail?: Pick<BookingConfirmationEmailService, 'sendIfNeeded'>
  requestEmail?: Pick<BookingRequestEmailService, 'sendDeclined'>
}

export class BookingRequestService {
  private readonly adminClient: () => ReturnType<typeof createAdminClient>
  private readonly confirmationEmail: Pick<BookingConfirmationEmailService, 'sendIfNeeded'>
  private readonly requestEmail: Pick<BookingRequestEmailService, 'sendDeclined'>

  constructor(dependencies: BookingRequestServiceDependencies = {}) {
    this.adminClient = dependencies.adminClient || createAdminClient
    this.confirmationEmail = dependencies.confirmationEmail || new BookingConfirmationEmailService()
    this.requestEmail = dependencies.requestEmail || new BookingRequestEmailService()
  }

  confirm(input: DecisionInput): Promise<BookingRequestDecisionResult> {
    return this.decide('confirm', input)
  }

  decline(
    input: DecisionInput & { reason?: string | null; category?: DeclineCategory; cancelConfirmed?: boolean }
  ): Promise<BookingRequestDecisionResult> {
    return this.decide(
      input.cancelConfirmed === true ? 'cancel' : 'decline',
      input,
      input.reason?.trim() || null,
      input.category ?? null
    )
  }

  private async decide(
    decision: Decision,
    { venueId, bookingId, adminUserId }: DecisionInput,
    reason: string | null = null,
    category: DeclineCategory | null = null
  ): Promise<BookingRequestDecisionResult> {
    const supabase = this.adminClient()

    const { data: booking, error: bookingError } = await supabase
      .from('bookings')
      .select('*')
      .eq('id', bookingId)
      .maybeSingle()
    if (bookingError) {
      throw new Error(`Failed to load booking: ${bookingError.message}`)
    }
    if (!booking) {
      throw notFound('Booking not found')
    }
    if (booking.venue_id !== venueId) {
      throw badRequest('Booking does not belong to this venue')
    }
    const wasConfirmed = booking.status === 'confirmed'
    if (decision === 'cancel') {
      if (!wasConfirmed) {
        throw conflict('This booking is no longer confirmed')
      }
      if (isPastBookingStart(booking.date, booking.start_time)) {
        throw badRequest('This booking has already started')
      }
    } else if (booking.status !== 'pending') {
      if (decision === 'decline') {
        throw conflict('This request is no longer pending')
      }
      throw badRequest('Only pending requests can be confirmed or declined')
    }

    const { data: venue, error: venueError } = await supabase
      .from('venues')
      .select('booking_mode, instant_booking')
      .eq('id', venueId)
      .maybeSingle()
    if (venueError) {
      throw new Error(`Failed to load venue: ${venueError.message}`)
    }
    if (!venue || resolveVenueBookingMode(venue) !== 'request_to_book') {
      throw badRequest('Only request-to-book venues can be confirmed here')
    }

    // A venue may have switched to request-to-book after taking payment.
    if (decision !== 'confirm') {
      const { data: payments, error } = await supabase
        .from('payments')
        .select('status, amount, refund_amount')
        .eq('booking_id', bookingId)
      if (error) {
        throw new Error(`Failed to verify booking payments: ${error.message}`)
      }
      // Stripe marks partial refunds as refunded too.
      const hasActivePayment = payments.some(payment => {
        if (payment.status === 'failed') return false
        return payment.status !== 'refunded' || payment.refund_amount == null || payment.refund_amount < payment.amount
      })
      if (hasActivePayment) {
        throw conflict('This booking has an active payment. Resolve the payment or refund first, then retry.')
      }
    }

    if (decision === 'confirm') {
      const { data: overlapping, error: overlapError } = await supabase
        .from('bookings')
        .select('start_time, end_time')
        .eq('venue_id', venueId)
        .eq('date', booking.date)
        .eq('status', 'confirmed')
        .lt('start_time', booking.end_time)
        .gt('end_time', booking.start_time)
        .limit(1)
      if (overlapError) {
        throw new Error(`Failed to check for overlapping bookings: ${overlapError.message}`)
      }
      const clash = overlapping?.[0]
      if (clash) {
        throw conflict(
          `This time overlaps a confirmed booking, ${formatBookingTimeRange(clash.start_time, clash.end_time)}.`
        )
      }
    }

    const nextStatus = decision === 'confirm' ? 'confirmed' : 'cancelled'
    const answeredAt = new Date()
    const { data: updated, error: updateError } = await supabase
      .from('bookings')
      .update({ status: nextStatus, updated_at: answeredAt.toISOString() })
      .eq('id', bookingId)
      .eq('status', booking.status)
      .select('*')
      .maybeSingle()
    if (updateError) {
      throw new Error(`Failed to update booking: ${updateError.message}`)
    }
    if (!updated) {
      throw conflict('This request was already answered')
    }

    const answerMinutes = decision === 'cancel'
      ? null
      : Math.round((answeredAt.getTime() - new Date(booking.created_at).getTime()) / 60_000)

    // audit_logs.action only allows create/update/delete, so the decision itself goes in new_values.
    const { error: auditError } = await supabase
      .from('audit_logs')
      .insert({
        table_name: 'bookings',
        record_id: bookingId,
        action: 'update',
        old_values: booking,
        new_values: {
          ...updated,
          request_decision: decision === 'confirm' ? 'confirmed' : wasConfirmed ? 'cancelled_by_venue' : 'declined',
          ...(decision !== 'confirm' ? { decline_reason: reason } : {}),
          ...(decision === 'decline' ? { decline_category: category } : {}),
          ...(answerMinutes !== null ? { answer_minutes: answerMinutes } : {}),
        },
        user_id: adminUserId,
      })
    if (auditError) {
      // The decision is already saved; a missing log line must not stop the renter's email.
      console.error('Failed to write booking request audit log', auditError)
    }

    let emailSent = true
    try {
      if (decision === 'confirm') {
        await this.confirmationEmail.sendIfNeeded(bookingId)
      } else {
        await this.requestEmail.sendDeclined(bookingId, reason, { wasConfirmed })
      }
    } catch (error) {
      // The decision stands; the admin sees "email not sent" and can follow up by hand.
      emailSent = false
      console.error(`Booking request ${decision} email failed`, error)
    }

    return { booking: updated as Booking, previousStatus: booking.status, emailSent, answerMinutes }
  }
}
