import { act, fireEvent, render, screen } from '@testing-library/react'
import { BookingTicket } from '../booking-ticket'

const mockGetBooking = jest.fn()
const mockVenue = {
  id: 'venue-1',
  name: 'Memorial Park',
  booking_mode: 'instant_slots',
  instant_booking: true,
  insurance_required: false,
  address: '1401 Olympic Blvd',
  city: 'Santa Monica',
  state: 'CA',
  zip_code: '90404',
}

jest.mock('@/lib/api/bookings', () => ({
  bookingApi: { getBooking: (...args: unknown[]) => mockGetBooking(...args) },
}))
jest.mock('@/hooks/useVenues', () => ({ useVenue: (id: string | null) => ({ data: id ? mockVenue : null }) }))
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }))
jest.mock('posthog-js/react', () => ({ usePostHog: () => ({ capture: jest.fn() }) }))
jest.mock('@/components/payments/payment-modal', () => ({
  PaymentModal: ({ open, onOpenChange, onSuccess }: {
    open: boolean
    onOpenChange: (open: boolean) => void
    onSuccess: () => void
  }) => open ? (
    <button onClick={() => { onOpenChange(false); onSuccess() }}>Stripe accepts the card</button>
  ) : null,
}))

describe('BookingTicket after an in-app payment', () => {
  // What the server holds. Only the Stripe webhook moves it on from pending.
  let status: string

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    status = 'pending'
    mockGetBooking.mockImplementation(async () => ({
      id: 'booking-1',
      venue_id: 'venue-1',
      renter_id: 'renter-1',
      date: '2099-12-30',
      start_time: '09:00:00',
      end_time: '10:00:00',
      recurring_type: 'none',
      total_amount: 100,
      insurance_required: false,
      insurance_approved: false,
      status,
    }))
  })

  afterEach(() => jest.useRealTimers())

  const pass = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms) })

  const pay = async ({ isVenueOwner = false } = {}) => {
    const view = render(
      <BookingTicket bookingId="booking-1" isRenter isVenueOwner={isVenueOwner} isAdmin={false} />
    )
    await pass(0)
    expect(screen.getByText('Awaiting payment')).toBeInTheDocument()
    fireEvent.click(screen.getAllByRole('button', { name: /Pay/ })[0])
    fireEvent.click(screen.getByRole('button', { name: 'Stripe accepts the card' }))
    return view
  }

  const expectPaidWithNothingToPress = () => {
    expect(screen.getByText('Payment received')).toBeInTheDocument()
    expect(screen.queryByText('Awaiting payment')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Pay/ })).not.toBeInTheDocument()
    // Cancelling before the webhook records the payment would not refund it.
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Confirm' })).not.toBeInTheDocument()
  }

  it('shows the payment as received until a late webhook confirms the booking', async () => {
    await pay()
    expectPaidWithNothingToPress()

    // Step in small increments so a loading flash or a returning Pay button would be caught.
    for (let elapsed = 0; elapsed < 7000; elapsed += 500) {
      await pass(500)
      expectPaidWithNothingToPress()
    }

    status = 'confirmed'
    await pass(2000)
    expect(screen.getByText('Confirmed')).toBeInTheDocument()
    expect(screen.queryByText('Payment received')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()

    const calls = mockGetBooking.mock.calls.length
    await pass(60000)
    expect(mockGetBooking).toHaveBeenCalledTimes(calls)
  })

  it('stops checking at the limit and says confirmation is delayed, still without a Pay button', async () => {
    await pay()
    await pass(30000)

    expectPaidWithNothingToPress()
    expect(screen.getByText(/taking longer than usual/)).toBeInTheDocument()

    const calls = mockGetBooking.mock.calls.length
    await pass(60000)
    expect(mockGetBooking).toHaveBeenCalledTimes(calls)
    expectPaidWithNothingToPress()
  })

  it('reaches the limit even when a check never answers', async () => {
    await pay()
    mockGetBooking.mockImplementation(() => new Promise(() => {}))
    await pass(30000)

    expectPaidWithNothingToPress()
    expect(screen.getByText(/taking longer than usual/)).toBeInTheDocument()
  })

  it('still shows the confirmation when the last check answers after the limit', async () => {
    await pay()
    mockGetBooking.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 40000))
      return { ...(await mockGetBooking.mock.results[0].value), status: 'confirmed' }
    })
    await pass(30000)
    expect(screen.getByText(/taking longer than usual/)).toBeInTheDocument()

    await pass(20000)
    expect(screen.getByText('Confirmed')).toBeInTheDocument()
  })

  it('keeps checking when one check fails', async () => {
    await pay()
    mockGetBooking.mockRejectedValueOnce(new Error('Network error'))
    await pass(2000)
    expectPaidWithNothingToPress()

    status = 'confirmed'
    await pass(2000)
    expect(screen.getByText('Confirmed')).toBeInTheDocument()
  })

  it('offers no owner actions either while the payment is being recorded', async () => {
    await pay({ isVenueOwner: true })
    expectPaidWithNothingToPress()
  })

  it('stops checking when the renter leaves the page', async () => {
    const { unmount } = await pay()
    await pass(2000)
    const calls = mockGetBooking.mock.calls.length
    expect(calls).toBeGreaterThan(1)
    unmount()

    await pass(60000)
    expect(mockGetBooking).toHaveBeenCalledTimes(calls)
  })
})
