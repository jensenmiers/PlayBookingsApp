import { isPastBookingStart } from '@/utils/dateHelpers'
import { resolveVenueBookingMode } from '@/lib/booking-mode'
import { REQUEST_REPLY_TIME } from '@/lib/requestReplyCopy'
import type { PaymentWait } from '@/hooks/useBookings'
import type { Booking, Venue } from '@/types'

const cancellationRefundDescriptions = {
  pending: 'Your refund is pending.',
  succeeded: 'Your refund has been issued.',
  failed: 'Your refund could not be completed. We’re reviewing it.',
}

type BookingTicketVenue = Pick<Venue, 'instant_booking' | 'booking_mode' | 'insurance_required'>

export interface TicketState {
  canPay: boolean
  canCancel: boolean
  isPast: boolean
  insuranceGated: boolean
  primaryAction: 'pay' | 'directions' | 'book-again' | null
  showAmount: 'prominent' | 'subdued'
  /** Word shown after a subdued amount. Request-to-book venues never take payment in the app. */
  amountSuffix: 'paid' | 'estimate'
  statusLabel: string
  statusDescription: string
  statusVariant: 'pending' | 'pending-insurance' | 'confirmed' | 'cancelled' | 'completed'
}

export function getTicketState(
  booking: Booking,
  venue: BookingTicketVenue | null,
  paymentWait: PaymentWait = null
): TicketState {
  const isPast = isPastBookingStart(booking.date, booking.start_time)
  const isRequestToBookVenue = venue !== null && resolveVenueBookingMode(venue) === 'request_to_book'
  const insuranceGated =
    venue !== null &&
    !isRequestToBookVenue &&
    booking.insurance_required &&
    !booking.insurance_approved &&
    booking.status === 'pending'
  const isRequestToBookPending = booking.status === 'pending' && isRequestToBookVenue

  const canPay =
    booking.status === 'pending' &&
    !isPast &&
    !isRequestToBookPending &&
    (!booking.insurance_required || booking.insurance_approved)

  const canCancel =
    !isPast &&
    (booking.status === 'pending' || booking.status === 'confirmed')

  let primaryAction: TicketState['primaryAction'] = null
  if (canPay) {
    primaryAction = 'pay'
  } else if (booking.status === 'confirmed' && !isPast) {
    primaryAction = 'directions'
  } else if (booking.status === 'completed' || booking.status === 'cancelled') {
    primaryAction = 'book-again'
  }

  const showAmount: TicketState['showAmount'] = booking.status === 'pending' ? 'prominent' : 'subdued'

  let statusLabel: string
  let statusDescription: string
  let statusVariant: TicketState['statusVariant']

  switch (booking.status) {
    case 'pending':
      if (isRequestToBookPending && !isPast) {
        statusLabel = 'Request sent'
        statusDescription = `You're not booked yet. We'll email you an answer ${REQUEST_REPLY_TIME}.`
        statusVariant = 'pending'
      } else if (insuranceGated) {
        statusLabel = 'Pending'
        statusDescription = 'Insurance verification required before payment'
        statusVariant = 'pending-insurance'
      } else if (canPay) {
        statusLabel = 'Pending'
        statusDescription = 'Awaiting payment'
        statusVariant = 'pending'
      } else if (isPast) {
        statusLabel = 'Expired'
        statusDescription = 'This booking has expired'
        statusVariant = 'cancelled'
      } else {
        statusLabel = 'Pending'
        statusDescription = 'Awaiting owner confirmation'
        statusVariant = 'pending'
      }
      break
    case 'confirmed':
      statusLabel = 'Confirmed'
      statusDescription = isPast ? 'This booking has passed' : "You're all set!"
      statusVariant = 'confirmed'
      break
    case 'cancelled':
      statusLabel = 'Cancelled'
      statusDescription = isRequestToBookVenue
        ? 'Declined by the venue or cancelled. Check your email for details.'
        : 'This booking was cancelled'
      if (booking.cancellation_refund_status) {
        statusDescription = cancellationRefundDescriptions[booking.cancellation_refund_status]
      }
      statusVariant = 'cancelled'
      break
    case 'completed':
      statusLabel = 'Completed'
      statusDescription = 'This booking has been completed'
      statusVariant = 'completed'
      break
  }

  if (paymentWait) {
    return {
      canPay: false,
      canCancel: false,
      isPast,
      insuranceGated: false,
      primaryAction: null,
      showAmount: 'subdued',
      amountSuffix: 'paid',
      statusLabel: 'Payment received',
      statusDescription: paymentWait === 'checking'
        ? 'Confirming your booking...'
        : "Confirmation is taking longer than usual. We'll email you when it's done.",
      statusVariant: 'pending',
    }
  }

  return {
    canPay,
    canCancel,
    isPast,
    insuranceGated,
    primaryAction,
    showAmount,
    amountSuffix: isRequestToBookVenue ? 'estimate' : 'paid',
    statusLabel,
    statusDescription,
    statusVariant,
  }
}
