/**
 * Unit tests for CreateBookingForm
 * Watched field values drive the summary, recurring options and conflict check
 */

import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { CreateBookingForm } from '../create-booking-form'

const mockCheckConflicts = jest.fn()

const venue = {
  id: 'venue-1',
  name: 'Test Gym',
  hourly_rate: 100,
  instant_booking: false,
  insurance_required: true,
}

jest.mock('@/hooks/useBookings', () => ({
  useCreateBooking: () => ({ createBooking: jest.fn(), loading: false }),
  useCheckConflicts: () => ({ check: mockCheckConflicts, data: null, loading: false }),
}))

jest.mock('@/hooks/usePaymentIntent', () => ({
  useCreatePaymentIntent: () => ({ createIntent: jest.fn() }),
  useCreateSetupIntent: () => ({ createSetupIntent: jest.fn() }),
  useDeleteUnpaidBooking: () => ({ deleteBooking: jest.fn() }),
}))

jest.mock('@/hooks/useVenues', () => ({
  useVenues: () => ({ data: [venue], loading: false }),
  useVenue: () => ({ data: venue }),
}))

jest.mock('@/contexts/AuthModalContext', () => ({
  useAuthModal: () => ({ openAuthModal: jest.fn() }),
}))

jest.mock('@stripe/stripe-js', () => ({
  loadStripe: () => Promise.resolve(null),
}))

function renderForm() {
  return render(
    <CreateBookingForm
      venueId="venue-1"
      initialDate={new Date(2027, 0, 15)}
      initialStartTime="09:00"
      initialEndTime="10:00"
    />
  )
}

function summaryTimeLine() {
  return screen.getByText('Time:').parentElement
}

beforeEach(() => {
  mockCheckConflicts.mockReset()
  mockCheckConflicts.mockResolvedValue({ hasConflict: false })
})

describe('CreateBookingForm', () => {
  it('updates the booking summary when the start and end times change', () => {
    renderForm()

    expect(summaryTimeLine()).toHaveTextContent('Time: 9:00 AM - 10:00 AM')

    fireEvent.change(screen.getByLabelText('Start Time'), { target: { value: '18:00' } })
    fireEvent.change(screen.getByLabelText('End Time'), { target: { value: '20:00' } })

    expect(summaryTimeLine()).toHaveTextContent('Time: 6:00 PM - 8:00 PM')
  })

  it('updates the booking summary when new initial times are passed in', () => {
    const { rerender } = renderForm()

    rerender(
      <CreateBookingForm
        venueId="venue-1"
        initialDate={new Date(2027, 0, 15)}
        initialStartTime="18:00"
        initialEndTime="20:00"
      />
    )

    expect(summaryTimeLine()).toHaveTextContent('Time: 6:00 PM - 8:00 PM')
  })

  it('shows the recurring end date, bounded by the chosen date, once a repeat is picked', () => {
    renderForm()

    expect(screen.queryByLabelText('Recurring End Date')).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('Recurring Booking'), { target: { value: 'weekly' } })

    expect(screen.getByText('Bookings will repeat every week')).toBeInTheDocument()
    expect(screen.getByLabelText('Recurring End Date')).toHaveAttribute('min', '2027-01-15')
  })

  it('checks conflicts with the latest times after they change', async () => {
    renderForm()

    fireEvent.change(screen.getByLabelText('Start Time'), { target: { value: '18:00' } })
    fireEvent.change(screen.getByLabelText('End Time'), { target: { value: '20:00' } })

    await waitFor(() => {
      expect(mockCheckConflicts).toHaveBeenLastCalledWith({
        venue_id: 'venue-1',
        date: '2027-01-15',
        start_time: '18:00:00',
        end_time: '20:00:00',
      })
    })
  })
})
