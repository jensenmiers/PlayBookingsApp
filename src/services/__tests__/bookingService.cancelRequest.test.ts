jest.mock('@/repositories/bookingRepository')
jest.mock('../auditService')
jest.mock('../paymentService')
jest.mock('../bookingRequestEmailService')
jest.mock('@/lib/stripe', () => ({ stripe: {} }))
jest.mock('@/lib/supabase/server', () => ({
  createClient: jest.fn(),
}))

import { BookingService } from '../bookingService'
import { createClient } from '@/lib/supabase/server'
import { BookingRepository } from '@/repositories/bookingRepository'
import { BookingRequestEmailService } from '../bookingRequestEmailService'

const RENTER_ID = 'renter-1'
const OWNER_ID = 'owner-1'

function setup({ status = 'confirmed', bookingMode = 'request_to_book' } = {}) {
  const booking = {
    id: 'booking-1',
    venue_id: 'venue-1',
    renter_id: RENTER_ID,
    date: '2099-11-28',
    start_time: '08:00:00',
    end_time: '10:00:00',
    status,
  }
  const rows: Record<string, unknown> = {
    venues: { owner_id: OWNER_ID, booking_mode: bookingMode, instant_booking: false },
    users: { is_admin: false },
  }
  ;(createClient as jest.Mock).mockResolvedValue({
    from: (table: string) => ({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      single: jest.fn().mockResolvedValue({ data: rows[table], error: null }),
    }),
  })

  const service = new BookingService()
  const { bookingRepo, bookingRequestEmailService: emails } = service as unknown as {
    bookingRepo: jest.Mocked<BookingRepository>
    bookingRequestEmailService: jest.Mocked<BookingRequestEmailService>
  }
  bookingRepo.findById.mockResolvedValue(booking as never)
  bookingRepo.update.mockResolvedValue({ ...booking, status: 'cancelled' } as never)
  return { service, emails }
}

describe('BookingService.cancelBooking - request-to-book emails', () => {
  beforeEach(() => jest.clearAllMocks())

  it.each([
    ['confirmed', true],
    ['pending', false],
  ])('emails about a %s booking the renter cancels', async (status, wasConfirmed) => {
    const { service, emails } = setup({ status })

    await service.cancelBooking('booking-1', RENTER_ID)

    expect(emails.sendCancelledByRenter).toHaveBeenCalledWith('booking-1', { wasConfirmed })
  })

  it('still cancels when the emails fail', async () => {
    const { service, emails } = setup()
    emails.sendCancelledByRenter.mockRejectedValue(new Error('Resend down'))
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})

    const result = await service.cancelBooking('booking-1', RENTER_ID)

    expect(result.booking.status).toBe('cancelled')
    expect(consoleError).toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it.each([
    ['the venue takes payment in the app', { bookingMode: 'instant_slots' }, RENTER_ID],
    ['the owner cancels', {}, OWNER_ID],
    ['the booking was already cancelled', { status: 'cancelled' }, RENTER_ID],
  ])('sends nothing when %s', async (_case, options, userId) => {
    const { service, emails } = setup(options)

    await service.cancelBooking('booking-1', userId)

    expect(emails.sendCancelledByRenter).not.toHaveBeenCalled()
  })
})
