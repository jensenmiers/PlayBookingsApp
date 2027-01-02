import type { CreateEmailOptions } from 'resend'
import {
  formatBookingDate,
  formatBookingTimeRange,
} from '@/emails/booking-confirmation-email'
import { formatCurrency } from '@/utils/currency'
import { REQUEST_REPLY_PROMISE, REQUEST_REPLY_TIME } from '@/lib/requestReplyCopy'
import { createAdminClient } from '@/lib/supabase/admin'
import { calculateDuration } from '@/utils/dateHelpers'
import {
  BookingConfirmationEmailDataError,
  BookingConfirmationEmailDeliveryError,
  LazyResendEmailClient,
  readBookingEmailConfig,
  type BookingEmailConfig,
  type ResendEmailClient,
} from './bookingConfirmationEmailService'

/**
 * Emails for request-to-book venues, where a renter asks for a time and an
 * admin confirms it offline. Confirmation itself reuses
 * BookingConfirmationEmailService; this service covers the request notice,
 * the renter's receipt, the decline, and a cancellation by the renter.
 *
 * Admin recipients are the existing booking BCC list (BOOKING_EMAIL_BCC).
 */

export interface BookingRequestEmailRecord {
  bookingId: string
  renterEmail: string
  renterName: string | null
  renterFirstName: string | null
  renterPhone: string | null
  venueName: string
  date: string
  startTime: string
  endTime: string
  totalAmount: number
  activity: string | null
  notes: string | null
  insuranceRequired: boolean
}

export interface BookingRequestEmailStore {
  getByBookingId(bookingId: string): Promise<BookingRequestEmailRecord | null>
}

interface BookingRequestEmailServiceDependencies {
  store?: BookingRequestEmailStore
  resend?: ResendEmailClient
  config?: BookingEmailConfig
}

export class SupabaseBookingRequestEmailStore implements BookingRequestEmailStore {
  async getByBookingId(bookingId: string): Promise<BookingRequestEmailRecord | null> {
    const supabase = createAdminClient()
    const { data: booking, error } = await supabase
      .from('bookings')
      .select('id, renter_id, venue_id, date, start_time, end_time, total_amount, activity, notes')
      .eq('id', bookingId)
      .maybeSingle()

    if (error) {
      throw new Error(`Failed to load booking request: ${error.message}`)
    }
    if (!booking) {
      return null
    }

    const [renterResult, venueResult] = await Promise.all([
      supabase
        .from('users')
        .select('email, first_name, last_name, phone')
        .eq('id', booking.renter_id)
        .maybeSingle(),
      supabase
        .from('venues')
        .select('name, insurance_required')
        .eq('id', booking.venue_id)
        .maybeSingle(),
    ])

    if (renterResult.error) {
      throw new Error(`Failed to load booking request renter: ${renterResult.error.message}`)
    }
    if (venueResult.error) {
      throw new Error(`Failed to load booking request venue: ${venueResult.error.message}`)
    }
    if (!renterResult.data?.email || !venueResult.data) {
      return null
    }

    const renterName = [renterResult.data.first_name, renterResult.data.last_name]
      .filter(Boolean)
      .join(' ')

    return {
      bookingId: booking.id,
      renterEmail: renterResult.data.email,
      renterName: renterName || null,
      renterFirstName: renterResult.data.first_name || null,
      renterPhone: renterResult.data.phone ?? null,
      venueName: venueResult.data.name,
      date: booking.date,
      startTime: booking.start_time,
      endTime: booking.end_time,
      totalAmount: Number(booking.total_amount),
      activity: booking.activity ?? null,
      notes: booking.notes ?? null,
      insuranceRequired: venueResult.data.insurance_required === true,
    }
  }
}

function toUtcNoon(date: string): Date {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day, 12))
}

/** "Sat, Nov 28" */
function formatShortDate(date: string): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
  }).format(toUtcNoon(date))
}

function summaryLines(record: BookingRequestEmailRecord, wasConfirmed = false): string[] {
  return [
    `Venue: ${record.venueName}`,
    `Date: ${formatBookingDate(record.date)}`,
    `Time: ${formatBookingTimeRange(record.startTime, record.endTime)}`,
    `Planning: ${record.activity || 'Not given'}`,
    `Estimated total: ${formatCurrency(record.totalAmount)}${wasConfirmed ? '' : ' (no payment taken)'}`,
  ]
}

/**
 * The block an admin copies to the church contact, unchanged. It carries the renter's
 * first name and no other contact details. The format is documented in
 * docs/operations/request-forward-template.md; keep the two in step.
 */
function forwardBlockLines(record: BookingRequestEmailRecord): string[] {
  return [
    '--- FORWARD TO THE CHURCH ---',
    `Name:       ${record.renterFirstName || 'Not given'}`,
    `Date:       ${formatBookingDate(record.date)}`,
    `Time:       ${formatBookingTimeRange(record.startTime, record.endTime)}`,
    `Hours:      ${calculateDuration(record.startTime, record.endTime)}`,
    `Activity:   ${record.activity || 'Not given'}`,
    `Message:    ${record.notes || 'None'}`,
    ...(record.insuranceRequired
      ? [`Insurance:  ${record.venueName} must be listed as an additional insured on the renter's policy.`]
      : []),
    '--- END ---',
  ]
}

export class BookingRequestEmailService {
  private readonly store: BookingRequestEmailStore
  private readonly resend: ResendEmailClient
  private readonly config: BookingEmailConfig

  constructor(dependencies: BookingRequestEmailServiceDependencies = {}) {
    this.store = dependencies.store || new SupabaseBookingRequestEmailStore()
    this.config = dependencies.config || readBookingEmailConfig()
    this.resend = dependencies.resend || new LazyResendEmailClient(this.config.apiKey)
  }

  /** Sends the new-request notice to the admins and a receipt to the renter. */
  async sendRequestReceived(bookingId: string): Promise<void> {
    const record = await this.load(bookingId)
    const date = formatBookingDate(record.date)
    const time = formatBookingTimeRange(record.startTime, record.endTime)
    const failures: string[] = []

    if (this.config.bcc.length > 0 || this.config.overrideTo) {
      const who = record.renterName || record.renterEmail
      const hours = calculateDuration(record.startTime, record.endTime)
      const hourlyRate = hours > 0 ? record.totalAmount / hours : record.totalAmount
      const adminText = [
        'NEW COURT REQUEST: ACTION NEEDED',
        '',
        `${who} wants to book ${record.venueName}.`,
        `They are not booked yet. They've been told they'll get an answer by email ${REQUEST_REPLY_TIME}.`,
        '',
        ...forwardBlockLines(record),
        '',
        `Estimate: ${formatCurrency(record.totalAmount)} at ${formatCurrency(hourlyRate)}/hr. No payment taken.`,
        '',
        "WHO'S ASKING",
        `Name:   ${record.renterName || 'Not given'}`,
        `Email:  ${record.renterEmail}`,
        `Phone:  ${record.renterPhone || 'Not given'}`,
        '',
        'WHAT TO DO NEXT',
        `1. Check this time with ${record.venueName}.`,
        '   Copy only the block above. Check the Message line for contact details first.',
        '2. Confirm or decline it in Super Admin, on the venue\'s Bookings tab:',
        `   ${this.config.appUrl}/super-admin`,
        '   The renter is emailed either way, and you get a copy.',
        '',
        `Request #${record.bookingId}`,
      ].join('\n')

      const error = await this.send(
        {
          to: this.config.overrideTo ? [this.config.overrideTo] : this.config.bcc,
          replyTo: this.config.replyTo,
          subject: this.testSubject(
            `ACTION NEEDED: new court request from ${who}, ${formatShortDate(record.date)}, ${time}`,
            record
          ),
          text: adminText,
        },
        `booking-request-admin/${record.bookingId}`
      )
      if (error) failures.push(`admin notice: ${error}`)
    }

    const receiptText = [
      `Hi${record.renterName ? ` ${record.renterName}` : ''},`,
      '',
      "We got your request. You're not booked yet.",
      REQUEST_REPLY_PROMISE,
      '',
      ...summaryLines(record),
      '',
      `See your requests: ${this.config.appUrl}/my-bookings`,
    ].join('\n')

    const receiptError = await this.send(
      {
        to: [this.config.overrideTo || record.renterEmail],
        replyTo: this.config.replyTo,
        subject: this.testSubject(`Request received: ${record.venueName}, ${date}`, record),
        text: receiptText,
        // Admins get a copy of what the renter was told.
        ...(this.config.overrideTo || this.config.bcc.length === 0 ? {} : { bcc: this.config.bcc }),
      },
      `booking-request-receipt/${record.bookingId}`
    )
    if (receiptError) failures.push(`renter receipt: ${receiptError}`)

    if (failures.length > 0) {
      throw new BookingConfirmationEmailDeliveryError(
        `Failed to send booking request emails: ${failures.join('; ')}`
      )
    }
  }

  /**
   * Tells the renter their requested time isn't available, or, for a booking that was
   * already confirmed, that the venue cancelled it. Admins are BCC'd.
   */
  async sendDeclined(
    bookingId: string,
    reason?: string | null,
    { wasConfirmed = false }: { wasConfirmed?: boolean } = {}
  ): Promise<void> {
    const record = await this.load(bookingId)
    const date = formatBookingDate(record.date)
    const text = [
      `Hi${record.renterName ? ` ${record.renterName}` : ''},`,
      '',
      wasConfirmed
        ? `Sorry, ${record.venueName} can no longer host your booking, so it is cancelled.`
        : `Sorry, the time you asked for at ${record.venueName} isn't available.`,
      ...(reason?.trim() ? ['', `Note from the venue: ${reason.trim()}`] : []),
      '',
      ...summaryLines(record, wasConfirmed),
      '',
      `Request another time: ${this.config.appUrl}`,
    ].join('\n')

    const error = await this.send(
      {
        to: [this.config.overrideTo || record.renterEmail],
        replyTo: this.config.replyTo,
        subject: this.testSubject(
          `${wasConfirmed ? 'Booking cancelled' : 'Not available'}: ${record.venueName}, ${date}`,
          record
        ),
        text,
        ...(this.config.overrideTo || this.config.bcc.length === 0 ? {} : { bcc: this.config.bcc }),
      },
      `booking-request-${wasConfirmed ? 'cancelled-by-venue' : 'declined'}/${record.bookingId}`
    )

    if (error) {
      throw new BookingConfirmationEmailDeliveryError(`Failed to send decline email: ${error}`)
    }
  }

  /** Tells the admins a renter cancelled, and sends the renter a receipt. */
  async sendCancelledByRenter(
    bookingId: string,
    { wasConfirmed }: { wasConfirmed: boolean }
  ): Promise<void> {
    const record = await this.load(bookingId)
    const failures: string[] = []

    if (this.config.bcc.length > 0 || this.config.overrideTo) {
      const who = record.renterName || record.renterEmail
      const when = `${formatShortDate(record.date)}, ${formatBookingTimeRange(record.startTime, record.endTime)}`
      const adminText = [
        wasConfirmed
          ? `${who} cancelled a confirmed booking. Tell ${record.venueName} the time is free again.`
          : `${who} cancelled their request. You no longer need to confirm or decline it.`,
        '',
        ...summaryLines(record),
        '',
        `Email: ${record.renterEmail}`,
        `Phone: ${record.renterPhone || 'Not given'}`,
        '',
        `Request #${record.bookingId}`,
      ].join('\n')

      const error = await this.send(
        {
          to: this.config.overrideTo ? [this.config.overrideTo] : this.config.bcc,
          replyTo: this.config.replyTo,
          subject: this.testSubject(
            wasConfirmed
              ? `ACTION NEEDED: confirmed booking cancelled by ${who}, ${when}`
              : `Request cancelled by ${who}, ${when}`,
            record
          ),
          text: adminText,
        },
        `booking-request-cancelled-admin/${record.bookingId}`
      )
      if (error) failures.push(`admin notice: ${error}`)
    }

    const receiptText = [
      `Hi${record.renterName ? ` ${record.renterName}` : ''},`,
      '',
      `Your ${wasConfirmed ? 'booking' : 'request'} is cancelled.`,
      '',
      ...summaryLines(record),
      '',
      `Request another time: ${this.config.appUrl}`,
    ].join('\n')

    const receiptError = await this.send(
      {
        to: [this.config.overrideTo || record.renterEmail],
        replyTo: this.config.replyTo,
        subject: this.testSubject(`Cancelled: ${record.venueName}, ${formatBookingDate(record.date)}`, record),
        text: receiptText,
        ...(this.config.overrideTo || this.config.bcc.length === 0 ? {} : { bcc: this.config.bcc }),
      },
      `booking-request-cancelled-receipt/${record.bookingId}`
    )
    if (receiptError) failures.push(`renter receipt: ${receiptError}`)

    if (failures.length > 0) {
      throw new BookingConfirmationEmailDeliveryError(
        `Failed to send cancellation emails: ${failures.join('; ')}`
      )
    }
  }

  private async load(bookingId: string): Promise<BookingRequestEmailRecord> {
    if (!this.config.apiKey) {
      throw new BookingConfirmationEmailDeliveryError('RESEND_API_KEY is not configured')
    }

    const record = await this.store.getByBookingId(bookingId)
    if (!record) {
      throw new BookingConfirmationEmailDataError(`Booking request data not found for ${bookingId}`)
    }
    return record
  }

  private testSubject(subject: string, record: BookingRequestEmailRecord): string {
    return this.config.overrideTo ? `[TEST for ${record.renterEmail}] ${subject}` : subject
  }

  private async send(
    message: Pick<CreateEmailOptions, 'to' | 'replyTo' | 'subject' | 'bcc'> & { text: string },
    idempotencyKey: string
  ): Promise<string | null> {
    try {
      const { data, error } = await this.resend.emails.send(
        { from: this.config.from, ...message } as CreateEmailOptions,
        { idempotencyKey }
      )
      if (error || !data?.id) {
        return error?.message || 'Resend returned no email ID'
      }
      return null
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }
}
