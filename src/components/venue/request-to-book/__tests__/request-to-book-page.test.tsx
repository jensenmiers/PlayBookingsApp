import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Venue } from '@/types'
import { RequestToBookPage } from '../request-to-book-page'
import type { RequestTimeValues, RequestToBookPolicy } from '../use-request-to-book-form'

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

  describe('default date and time', () => {
    const everyDay = Array.from({ length: 7 }, (_, day) => ({
      day_of_week: day,
      start_time: '07:00:00',
      end_time: '22:00:00',
    }))
    const saturdayMorning = [{ day_of_week: 6, start_time: '08:00:00', end_time: '13:00:00' }]

    const renderPage = (
      venueAdminConfig: RequestToBookPolicy,
      initial?: Partial<RequestTimeValues>
    ) => render(
      <RequestToBookPage venue={venue} venueSlug="church" venueAdminConfig={venueAdminConfig} initial={initial} />
    )
    const expectRequest = (date: string, startTime: string, endTime: string) => {
      expect(screen.getByLabelText('Date')).toHaveValue(date)
      expect(screen.getByLabelText('Start time')).toHaveValue(startTime)
      expect(screen.getByLabelText('End time')).toHaveValue(endTime)
    }

    it('skips closed days and lands on the next open one', () => {
      renderPage({
        min_advance_booking_days: 1,
        operating_hours: [{ day_of_week: 6, start_time: '07:00:00', end_time: '22:00:00' }],
      })

      expectRequest('2026-11-28', '18:00', '19:00')
      expect(screen.queryByText(/isn't open on this day/)).not.toBeInTheDocument()
    })

    it('picks the open hour closest to 6 PM when 6 PM is outside the window', () => {
      renderPage({ min_advance_booking_days: 1, operating_hours: saturdayMorning })

      expectRequest('2026-11-28', '12:00', '13:00')
      expect(screen.getByText('$100.00')).toBeInTheDocument()
    })

    it('starts when the venue opens if the window has no full hour on the hour', () => {
      renderPage({ operating_hours: [{ day_of_week: 6, start_time: '18:30:00', end_time: '19:30:00' }] })

      expectRequest('2026-11-28', '18:30', '19:30')
    })

    it('leaves the full notice period when 6 PM tomorrow is already too soon', () => {
      jest.setSystemTime(new Date('2026-11-23T03:30:00.000Z')) // Sunday 7:30 PM in Los Angeles
      renderPage({ min_advance_booking_days: 1, operating_hours: everyDay })

      expectRequest('2026-11-23', '20:00', '21:00')
    })

    it('leaves time to fill in the form before the notice cutoff', () => {
      jest.setSystemTime(new Date('2026-11-23T01:55:00.000Z')) // Sunday 5:55 PM in Los Angeles
      renderPage({ min_advance_booking_days: 1, operating_hours: everyDay })

      expectRequest('2026-11-23', '19:00', '20:00')
    })

    it('keeps tomorrow when only the final half-hour start leaves enough notice', () => {
      jest.setSystemTime(new Date('2026-11-23T01:55:00.000Z')) // Sunday 5:55 PM in Los Angeles
      renderPage({
        min_advance_booking_days: 1,
        operating_hours: [{ day_of_week: 1, start_time: '18:00:00', end_time: '19:30:00' }],
      })

      expectRequest('2026-11-23', '18:30', '19:30')
    })

    it('moves to the following day when no hour tomorrow leaves enough notice', () => {
      jest.setSystemTime(new Date('2026-11-23T05:30:00.000Z')) // Sunday 9:30 PM in Los Angeles
      renderPage({ min_advance_booking_days: 1, operating_hours: everyDay })

      expectRequest('2026-11-24', '18:00', '19:00')
    })

    it('does not default to an hour that has already passed today', () => {
      jest.setSystemTime(new Date('2026-11-23T03:30:00.000Z')) // Sunday 7:30 PM in Los Angeles
      renderPage({ operating_hours: everyDay })

      expectRequest('2026-11-22', '20:00', '21:00')
    })

    it('skips blackout and holiday dates', () => {
      renderPage({
        min_advance_booking_days: 1,
        operating_hours: everyDay,
        blackout_dates: ['2026-11-23'],
        holiday_dates: ['2026-11-24'],
      })

      expectRequest('2026-11-25', '18:00', '19:00')
    })

    it('stays on the earliest allowed date when nothing is open soon', () => {
      renderPage({
        min_advance_booking_days: 1,
        operating_hours: [{ day_of_week: 6, start_time: '08:00:00', end_time: '08:30:00' }],
      })

      expect(screen.getByLabelText('Date')).toHaveValue('2026-11-23')
    })

    it('keeps a shared date even when the venue is closed that day', () => {
      renderPage({ operating_hours: saturdayMorning }, { date: '2026-11-24' })

      expect(screen.getByLabelText('Date')).toHaveValue('2026-11-24')
      expect(screen.getByText(/isn't open on this day/)).toBeInTheDocument()
    })

    it('fits the default time to a shared date without a time', () => {
      renderPage({ operating_hours: saturdayMorning }, { date: '2026-12-05' })

      expectRequest('2026-12-05', '12:00', '13:00')
    })

    it('gives a shared start time without an end time 1 hour', () => {
      renderPage({ operating_hours: saturdayMorning }, { date: '2026-12-05', startTime: '09:00' })

      expectRequest('2026-12-05', '09:00', '10:00')
    })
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
