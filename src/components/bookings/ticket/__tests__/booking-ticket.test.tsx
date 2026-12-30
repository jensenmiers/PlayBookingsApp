import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { BookingTicket } from '../booking-ticket'

const mockApi = { getBooking: jest.fn(), cancelBooking: jest.fn(), confirmBooking: jest.fn() }
const mockVenue = {
  id: 'venue-1',
  name: 'First Presbyterian Church of Hollywood',
  booking_mode: 'request_to_book',
  address: '1760 N Gower St',
  city: 'Hollywood',
  state: 'CA',
  zip_code: '90028',
}

jest.mock('@/lib/api/bookings', () => ({
  bookingApi: {
    getBooking: (...args: unknown[]) => mockApi.getBooking(...args),
    cancelBooking: (...args: unknown[]) => mockApi.cancelBooking(...args),
    confirmBooking: (...args: unknown[]) => mockApi.confirmBooking(...args),
  },
}))
jest.mock('@/hooks/useVenues', () => ({ useVenue: (id: string | null) => ({ data: id ? mockVenue : null }) }))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('posthog-js/react', () => ({ usePostHog: () => ({ capture: jest.fn() }) }))
jest.mock('@/components/payments/payment-modal', () => ({ PaymentModal: () => null }))

describe('BookingTicket', () => {
  // What the server holds: a successful change shows up only when the page asks for the booking again.
  let status: string

  beforeEach(() => {
    jest.clearAllMocks()
    status = 'pending'
    mockApi.getBooking.mockImplementation(async () => ({
      id: 'booking-1',
      venue_id: 'venue-1',
      renter_id: 'renter-1',
      date: '2099-12-30',
      start_time: '09:00:00',
      end_time: '10:00:00',
      recurring_type: 'none',
      total_amount: 100,
      status,
    }))
    mockApi.cancelBooking.mockImplementation(async () => {
      status = 'cancelled'
      return { refundIssued: false }
    })
    mockApi.confirmBooking.mockImplementation(async () => {
      status = 'confirmed'
      return {}
    })
  })

  const renderTicket = async (role: 'renter' | 'owner' = 'renter') => {
    render(
      <BookingTicket
        bookingId="booking-1"
        isRenter={role === 'renter'}
        isVenueOwner={role === 'owner'}
        isAdmin={false}
      />
    )
    await screen.findByText('Request sent')
  }

  const cancel = () => {
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel Booking' }))
  }

  it('shows the booking as cancelled, with nothing left to cancel', async () => {
    await renderTicket()
    cancel()

    expect(await screen.findByText('Cancelled')).toBeInTheDocument()
    expect(mockApi.cancelBooking).toHaveBeenCalledTimes(1)
    expect(screen.queryByText('Request sent')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  })

  it('keeps the booking and says why when cancelling fails', async () => {
    mockApi.cancelBooking.mockRejectedValue(new Error('Cannot cancel a booking that has already started'))
    await renderTicket()
    cancel()

    expect(await screen.findByText('Cannot cancel a booking that has already started')).toBeInTheDocument()
    expect(screen.getByText('Request sent')).toBeInTheDocument()
    expect(mockApi.getBooking).toHaveBeenCalledTimes(1)
  })

  it('shows the booking as confirmed after the owner confirms it', async () => {
    await renderTicket('owner')
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }))

    await waitFor(() => expect(screen.getByText('Confirmed')).toBeInTheDocument())
  })
})
