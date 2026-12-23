import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Venue } from '@/types'
import { RequestToBookPage } from '../request-to-book-page'

const mockCreateBooking = jest.fn()
const mockOpenAuthModal = jest.fn()

jest.mock('next/image', () => ({
  __esModule: true,
  default: ({ alt = '' }: { alt?: string }) => <div role="img" aria-label={alt} />,
}))
jest.mock('@/hooks/useBookings', () => ({
  useCreateBooking: () => ({ createBooking: mockCreateBooking, loading: false }),
}))
jest.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({ user: { id: 'user-1', email: 'user@example.com', phone: '323-555-0111' }, loading: false }),
}))
jest.mock('@/contexts/AuthModalContext', () => ({
  useAuthModal: () => ({ openAuthModal: mockOpenAuthModal }),
}))
jest.mock('@/lib/auth/useAuthResume', () => ({
  useRequestToBookAuthResume: jest.fn(),
}))
jest.mock('posthog-js/react', () => ({
  usePostHog: () => ({ capture: jest.fn() }),
}))

const venue = {
  id: 'venue-1',
  name: 'First Presbyterian Church of Hollywood',
  city: 'Los Angeles',
  state: 'CA',
  hourly_rate: 100,
  instant_booking: false,
  booking_mode: 'request_to_book',
  insurance_required: true,
  photos: ['https://example.com/gym.jpg'],
} as unknown as Venue

describe('RequestToBookPage (desktop)', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-11-22T20:00:00.000Z'))
    mockCreateBooking.mockResolvedValue({ data: { id: 'booking-1' }, error: null })
  })

  afterEach(() => jest.useRealTimers())

  it('starts from the date and times chosen on the venue page, with the venue and estimate beside the form', () => {
    render(
      <RequestToBookPage
        venue={venue}
        venueSlug="first-presbyterian-church-of-hollywood"
        initial={{ date: '2026-11-28', startTime: '08:00', endTime: '13:00' }}
      />
    )

    expect(screen.getByRole('heading', { name: 'Request to book' })).toBeInTheDocument()
    expect(screen.getByLabelText('Date')).toHaveValue('2026-11-28')
    expect(screen.getByLabelText('Start time')).toHaveValue('08:00')
    expect(screen.getByLabelText('End time')).toHaveValue('13:00')
    expect(screen.getByText('$500.00')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /First Presbyterian Church of Hollywood/ })).toHaveAttribute(
      'href',
      '/venue/first-presbyterian-church-of-hollywood'
    )
  })

  it('ignores a date before the earliest allowed date', () => {
    render(<RequestToBookPage venue={venue} venueSlug="church" initial={{ date: '2020-01-01' }} />)

    expect(screen.getByLabelText('Date')).toHaveValue('2026-11-22')
  })

  it('shows the weekday with the date', () => {
    render(<RequestToBookPage venue={venue} venueSlug="church" initial={{ date: '2026-11-26' }} />)

    expect(screen.getByText('Thu, Nov 26, 2026')).toBeInTheDocument()
  })

  it('marks required fields with an asterisk until they are filled in', () => {
    const { container } = render(<RequestToBookPage venue={venue} venueSlug="church" initial={{ date: '2026-11-28' }} />)
    const asteriskFor = (id: string) =>
      container.querySelector(`label[for="${id}"]`)?.parentElement?.querySelector('.text-destructive')

    expect(asteriskFor('request-activity')).toBeInTheDocument()
    expect(asteriskFor('request-phone')).not.toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('What are you planning?'), { target: { value: 'Pickup run' } })
    fireEvent.change(screen.getByLabelText('Phone'), { target: { value: '' } })

    expect(asteriskFor('request-activity')).not.toBeInTheDocument()
    expect(asteriskFor('request-phone')).toBeInTheDocument()
  })

  it('keeps a 1 hour request when the start time moves earlier', () => {
    render(<RequestToBookPage venue={venue} venueSlug="church" initial={{ date: '2026-11-28' }} />)

    fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '09:00' } })

    expect(screen.getByLabelText('End time')).toHaveValue('10:00')
    expect(screen.getByText('$100.00')).toBeInTheDocument()
  })

  it('keeps the chosen length when the start time changes', () => {
    render(
      <RequestToBookPage
        venue={venue}
        venueSlug="church"
        initial={{ date: '2026-11-28', startTime: '18:00', endTime: '20:00' }}
      />
    )

    fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '09:00' } })

    expect(screen.getByLabelText('End time')).toHaveValue('11:00')
  })

  it('keeps two hours when a later overlapping window covers the full request', () => {
    render(
      <RequestToBookPage
        venue={venue}
        venueSlug="church"
        venueAdminConfig={{
          operating_hours: [
            { day_of_week: 6, start_time: '08:00:00', end_time: '12:00:00' },
            { day_of_week: 6, start_time: '11:00:00', end_time: '15:00:00' },
          ],
        }}
        initial={{ date: '2026-11-28', startTime: '12:00', endTime: '14:00' }}
      />
    )

    const start = screen.getByLabelText('Start time')
    fireEvent.change(start, { target: { value: '11:00' } })

    expect(screen.getByLabelText('End time')).toHaveValue('13:00')
    expect(screen.getByRole('button', { name: '2 hours' })).toBeEnabled()
    expect(screen.getByText('$200.00')).toBeInTheDocument()
    expect(start.querySelectorAll('option[value="11:00"]')).toHaveLength(1)

    // A request starting before the overlap must still fit in the first window.
    fireEvent.change(start, { target: { value: '10:00' } })
    expect(screen.getByLabelText('End time').querySelector('option[value="13:00"]')).toBeNull()
  })

  it('ends at closing time when the chosen length runs past it', () => {
    render(
      <RequestToBookPage
        venue={venue}
        venueSlug="church"
        venueAdminConfig={{ operating_hours: [{ day_of_week: 6, start_time: '08:00:00', end_time: '12:00:00' }] }}
        initial={{ date: '2026-11-28', startTime: '08:00', endTime: '10:00' }}
      />
    )

    fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '11:00' } })

    expect(screen.getByLabelText('End time')).toHaveValue('12:00')
  })

  it('switches between 1 and 2 hours in one tap', () => {
    render(<RequestToBookPage venue={venue} venueSlug="church" initial={{ date: '2026-11-28' }} />)

    expect(screen.getByRole('button', { name: '1 hour' })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', { name: '2 hours' }))

    expect(screen.getByLabelText('End time')).toHaveValue('20:00')
    expect(screen.getByText('$200.00')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '2 hours' })).toHaveAttribute('aria-pressed', 'true')

    fireEvent.click(screen.getByRole('button', { name: '1 hour' }))

    expect(screen.getByLabelText('End time')).toHaveValue('19:00')
  })

  it.each([
    ['1 hour', '19:30', '$100.00'],
    ['2 hours', '20:30', '$200.00'],
  ])('preserves the half-hour hint when selecting %s', async (label, endTime, price) => {
    render(
      <RequestToBookPage
        venue={venue}
        venueSlug="church"
        venueAdminConfig={{
          operating_hours: [{ day_of_week: 6, start_time: '18:30:00', end_time: '20:30:00' }],
          request_hint_windows: [{ day_of_week: 6, start_time: '18:30:00', end_time: '19:30:00' }],
        }}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /^Sat / }))
    fireEvent.click(screen.getByRole('button', { name: label }))

    expect(screen.getByLabelText('End time')).toHaveValue(endTime)
    expect(screen.getByLabelText('Start time')).toHaveValue('18:30')
    expect(screen.getByText(price)).toBeInTheDocument()
    fireEvent.change(screen.getByLabelText('What are you planning?'), { target: { value: 'Pickup run' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }))
    await waitFor(() => expect(mockCreateBooking).toHaveBeenCalledWith(expect.objectContaining({
      start_time: '18:30:00',
      end_time: `${endTime}:00`,
    })))
  })

  it('hides the estimate for a 30-minute hint until a valid duration is selected', () => {
    render(
      <RequestToBookPage
        venue={venue}
        venueSlug="church"
        venueAdminConfig={{
          operating_hours: [{ day_of_week: 6, start_time: '18:00:00', end_time: '21:00:00' }],
          request_hint_windows: [{ day_of_week: 6, start_time: '18:00:00', end_time: '18:30:00' }],
        }}
      />
    )

    fireEvent.click(screen.getByRole('button', { name: /^Sat / }))

    expect(screen.queryByText('$50.00')).not.toBeInTheDocument()
    expect(screen.queryByText(/Estimate only/)).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '1 hour' }))

    expect(screen.getByLabelText('End time')).toHaveValue('19:00')
    expect(screen.getByText('$100.00')).toBeInTheDocument()
  })

  it('disables two hours when only 90 minutes remain before closing', () => {
    render(
      <RequestToBookPage
        venue={venue}
        venueSlug="church"
        venueAdminConfig={{ operating_hours: [{ day_of_week: 6, start_time: '08:00:00', end_time: '20:00:00' }] }}
        initial={{ date: '2026-11-28', startTime: '18:30', endTime: '19:30' }}
      />
    )

    expect(screen.getByRole('button', { name: '1 hour' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '2 hours' })).toBeDisabled()
  })

  it('disables 2 hours when it would run past closing time', () => {
    render(
      <RequestToBookPage
        venue={venue}
        venueSlug="church"
        venueAdminConfig={{ operating_hours: [{ day_of_week: 6, start_time: '08:00:00', end_time: '12:00:00' }] }}
        initial={{ date: '2026-11-28', startTime: '11:00', endTime: '12:00' }}
      />
    )

    expect(screen.getByRole('button', { name: '2 hours' })).toBeDisabled()
  })

  it('sends the request and shows the received screen', async () => {
    render(
      <RequestToBookPage
        venue={venue}
        venueSlug="church"
        initial={{ date: '2026-11-28', startTime: '08:00', endTime: '10:00' }}
      />
    )

    fireEvent.change(screen.getByLabelText('What are you planning?'), { target: { value: 'Pickup run' } })
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }))

    await waitFor(() => {
      expect(mockCreateBooking).toHaveBeenCalledWith(expect.objectContaining({
        date: '2026-11-28',
        start_time: '08:00:00',
        end_time: '10:00:00',
        activity: 'Pickup run',
        phone: '323-555-0111',
      }))
    })
    expect(await screen.findByText("Request sent. You're not booked yet.")).toBeInTheDocument()
  })
})
