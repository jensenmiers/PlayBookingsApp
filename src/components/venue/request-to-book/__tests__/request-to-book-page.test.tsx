import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { RequestToBookResumeState } from '@/lib/auth/authResume'
import type { Venue } from '@/types'
import { RequestToBookPage } from '../request-to-book-page'
import type { RequestTimeValues, RequestToBookPolicy } from '../use-request-to-book-form'

const mockCreateBooking = jest.fn()
const mockOpenAuthModal = jest.fn()
const mockUseAuthResume = jest.fn()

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
  useRequestToBookAuthResume: (args: unknown) => mockUseAuthResume(args),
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
    mockCreateBooking.mockReset()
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

  const everyDay = Array.from({ length: 7 }, (_, day) => ({
    day_of_week: day,
    start_time: '07:00:00',
    end_time: '22:00:00',
  }))
  const saturdayMorning = [{ day_of_week: 6, start_time: '08:00:00', end_time: '13:00:00' }]

  const renderPage = (
    venueAdminConfig: RequestToBookPolicy | null,
    initial?: Partial<RequestTimeValues>
  ) => render(
    <RequestToBookPage venue={venue} venueSlug="church" venueAdminConfig={venueAdminConfig} initial={initial} />
  )
  const expectRequest = (date: string, startTime: string, endTime: string) => {
    expect(screen.getByLabelText('Date')).toHaveValue(date)
    expect(screen.getByLabelText('Start time')).toHaveValue(startTime)
    expect(screen.getByLabelText('End time')).toHaveValue(endTime)
  }

  describe('default date and time', () => {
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

  describe('times the server would turn down', () => {
    const SUNDAY_8_PM = new Date('2026-11-23T04:00:00.000Z') // Los Angeles
    const SUNDAY_9_30_PM = new Date('2026-11-23T05:30:00.000Z')
    const oneDayNotice = { min_advance_booking_days: 1, operating_hours: everyDay }

    const pickDate = (date: string) => fireEvent.change(screen.getByLabelText('Date'), { target: { value: date } })
    const offeredStarts = () =>
      Array.from((screen.getByLabelText('Start time') as HTMLSelectElement).options)
        .filter((option) => option.text !== 'Choose a time')
        .map((option) => option.value)
    const expectTimeNotChosen = () => {
      for (const label of ['Start time', 'End time']) {
        expect((screen.getByLabelText(label) as HTMLSelectElement).selectedOptions[0]).toHaveTextContent('Choose a time')
      }
    }
    const send = () => {
      fireEvent.change(screen.getByLabelText('What are you planning?'), { target: { value: 'Pickup run' } })
      fireEvent.click(screen.getByRole('button', { name: 'Send request' }))
    }

    it('offers the last half-hour start when changing to a date with no eligible hourly starts', () => {
      jest.setSystemTime(new Date('2026-11-23T01:45:00.000Z')) // Sunday 5:45 PM in Los Angeles
      renderPage({
        min_advance_booking_days: 1,
        operating_hours: [{ day_of_week: 1, start_time: '17:00:00', end_time: '19:30:00' }],
      }, { date: '2026-11-30', startTime: '17:00' })

      pickDate('2026-11-23')
      expect(offeredStarts()).toEqual(['18:30'])
      fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '18:30' } })
      expectRequest('2026-11-23', '18:30', '19:30')
    })

    it('leaves out hours inside the notice period', () => {
      jest.setSystemTime(SUNDAY_8_PM)
      renderPage(oneDayNotice, { date: '2026-11-25' })

      expect(offeredStarts()).toHaveLength(15)
      pickDate('2026-11-23')

      expect(offeredStarts()).toEqual(['21:00'])
    })

    it('leaves out hours that have already passed when the venue has no operating hours', () => {
      renderPage(null) // Sunday noon in Los Angeles

      expect(offeredStarts()[0]).toBe('13:00')
      expect(offeredStarts().at(-1)).toBe('22:00')
    })

    it('defaults to a time still open when the venue has no operating hours', () => {
      jest.setSystemTime(SUNDAY_8_PM)
      renderPage(null)

      expectRequest('2026-11-22', '21:00', '22:00')
    })

    it.each([
      ['blackout', { blackout_dates: ['2026-11-26'] }],
      ['holiday', { holiday_dates: ['2026-11-26'] }],
    ])('offers no times on a %s date', (_, policy) => {
      renderPage(policy)
      pickDate('2026-11-26')

      expect(offeredStarts()).toEqual([])
      expect(screen.getByText(/isn't open on this day/)).toBeInTheDocument()
    })

    it('says a day is too late, not closed, and offers the next time the venue would accept', () => {
      jest.setSystemTime(SUNDAY_9_30_PM)
      renderPage(oneDayNotice, { date: '2026-11-25', startTime: '18:00', endTime: '20:00' })
      pickDate('2026-11-23')

      expect(screen.getByText("It's too late to request this day. Try a later date.")).toBeInTheDocument()
      expect(screen.queryByText(/isn't open on this day/)).not.toBeInTheDocument()
      expectTimeNotChosen()

      fireEvent.click(screen.getByRole('button', { name: 'Use Tue, Nov 24, 2026 at 6:00 PM' }))

      expectRequest('2026-11-24', '18:00', '20:00')
      expect(screen.queryByText(/too late/)).not.toBeInTheDocument()
    })

    it('offers the opening time when the window has no full hour on the hour', () => {
      renderPage({
        operating_hours: [
          ...saturdayMorning,
          { day_of_week: 5, start_time: '18:30:00', end_time: '19:30:00' },
        ],
      }, { date: '2026-11-28' })
      pickDate('2026-11-27')

      expect(offeredStarts()).toEqual(['18:30'])
      expect(screen.queryByText(/isn't open on this day/)).not.toBeInTheDocument()
    })

    it('does not call the venue closed when the date is cleared', () => {
      renderPage(oneDayNotice)
      pickDate('')

      expect(offeredStarts()).toEqual([])
      expect(screen.queryByText(/isn't open on this day|too late/)).not.toBeInTheDocument()
    })

    it('asks for a new time when a shared time is now too soon, without sending it', () => {
      jest.setSystemTime(SUNDAY_8_PM)
      renderPage(oneDayNotice, { date: '2026-11-23', startTime: '09:00', endTime: '10:00' })

      expect(screen.getByLabelText('Date')).toHaveValue('2026-11-23')
      expect(screen.getByText("It's too late to request 9:00 AM. Choose a later time.")).toBeInTheDocument()
      expectTimeNotChosen()

      send()
      expect(screen.getByText('Choose a later start time')).toBeInTheDocument()
      expect(mockCreateBooking).not.toHaveBeenCalled()

      fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '21:00' } })
      expectRequest('2026-11-23', '21:00', '22:00')
      expect(screen.queryByText(/It's too late|Choose a later start time/)).not.toBeInTheDocument()
    })

    it('says a shared date has passed instead of quietly swapping in another day', () => {
      renderPage(null, { date: '2026-11-20', startTime: '19:00', endTime: '20:00' })

      expect(screen.getByLabelText('Date')).toHaveValue('2026-11-20')
      expect(screen.getByText("It's too late to request this day. Try a later date.")).toBeInTheDocument()

      send()
      expect(screen.getByText('Choose a later date')).toBeInTheDocument()
      expect(mockCreateBooking).not.toHaveBeenCalled()

      pickDate('2026-11-25')
      expect(screen.queryByText('Choose a later date')).not.toBeInTheDocument()
    })

    it('keeps a shared time the server would still accept, however close the cutoff', () => {
      jest.setSystemTime(new Date('2026-11-23T01:55:00.000Z')) // Sunday 5:55 PM in Los Angeles
      renderPage(oneDayNotice, { date: '2026-11-23', startTime: '18:00', endTime: '19:00' })

      expectRequest('2026-11-23', '18:00', '19:00')
      expect(screen.queryByText(/too late/)).not.toBeInTheDocument()
    })

    it('catches a time whose cutoff passes while the form is open', () => {
      jest.setSystemTime(SUNDAY_8_PM)
      renderPage(oneDayNotice, { date: '2026-11-23', startTime: '21:00', endTime: '22:00' })
      fireEvent.change(screen.getByLabelText('What are you planning?'), { target: { value: 'Pickup run' } })

      jest.setSystemTime(new Date('2026-11-23T05:00:01.000Z')) // Just past 9 PM
      fireEvent.click(screen.getByRole('button', { name: 'Send request' }))

      expect(mockCreateBooking).not.toHaveBeenCalled()
      expect(screen.getByText('Choose a later date')).toBeInTheDocument()
      expect(screen.getByText("It's too late to request this day. Try a later date.")).toBeInTheDocument()
    })

    it('keeps the details but asks for a new time when a resumed time is now too soon', () => {
      jest.setSystemTime(SUNDAY_8_PM)
      renderPage(oneDayNotice)
      const { onResume } = mockUseAuthResume.mock.lastCall[0] as { onResume: (state: RequestToBookResumeState) => void }
      act(() => onResume({
        type: 'request-to-book',
        venueId: 'venue-1',
        date: '2026-11-23',
        startTime: '19:00',
        endTime: '20:00',
        activity: 'Pickup run',
        notes: 'Ten players',
        phone: '',
      }))

      expect(screen.getByText("It's too late to request 7:00 PM. Choose a later time.")).toBeInTheDocument()
      expect(screen.getByLabelText('What are you planning?')).toHaveValue('Pickup run')
      expect(screen.getByLabelText('Message to host (optional)')).toHaveValue('Ten players')
    })

    it('hides a shortcut when all eight upcoming Saturdays are blocked', () => {
      renderPage({
        request_hint_windows: saturdayMorning,
        blackout_dates: [
          '2026-11-28', '2026-12-05', '2026-12-12', '2026-12-19',
          '2026-12-26', '2027-01-02', '2027-01-09', '2027-01-16',
        ],
      }, { date: '2026-11-25' })

      expect(screen.queryByRole('button', { name: /^Sat / })).not.toBeInTheDocument()
      expectRequest('2026-11-25', '18:00', '19:00')
    })

    it('moves a usually-open hint past weeks the server would turn down', () => {
      jest.setSystemTime(new Date('2026-11-27T20:00:00.000Z')) // Friday noon in Los Angeles
      renderPage({
        min_advance_booking_days: 1,
        request_hint_windows: saturdayMorning,
        blackout_dates: ['2026-12-05'],
      })
      fireEvent.click(screen.getByRole('button', { name: /^Sat / }))

      expectRequest('2026-12-12', '08:00', '13:00')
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
