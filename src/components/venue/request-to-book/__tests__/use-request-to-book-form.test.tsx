import { act, renderHook } from '@testing-library/react'
import type { RequestSchedule } from '@/services/requestWindowService'
import type { Venue } from '@/types'

const mockCreateBooking = jest.fn()
const mockOpenAuthModal = jest.fn()

jest.mock('@/lib/venueAdminConfig', () => {
  const actual = jest.requireActual('@/lib/venueAdminConfig')
  return {
    ...actual,
    normalizeVenueAdminConfig: jest.fn((...args: Parameters<typeof actual.normalizeVenueAdminConfig>) =>
      actual.normalizeVenueAdminConfig(...args)
    ),
    getBookingPolicyViolation: jest.fn((...args: Parameters<typeof actual.getBookingPolicyViolation>) =>
      actual.getBookingPolicyViolation(...args)
    ),
  }
})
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

import {
  getBookingPolicyViolation,
  normalizeVenueAdminConfig,
} from '@/lib/venueAdminConfig'
import { useRequestToBookForm, type RequestToBookPolicy } from '../use-request-to-book-form'

const mockNormalize = normalizeVenueAdminConfig as jest.Mock
const mockPolicyViolation = getBookingPolicyViolation as jest.Mock

const venue = {
  id: 'venue-1',
  name: 'First Presbyterian Church of Hollywood',
  city: 'Los Angeles',
  state: 'CA',
  hourly_rate: 100,
  instant_booking: false,
  booking_mode: 'request_to_book',
  insurance_required: true,
} as unknown as Venue

const everyDay = Array.from({ length: 7 }, (_, day) => ({
  day_of_week: day,
  start_time: '07:00:00',
  end_time: '22:00:00',
}))

const policy: RequestToBookPolicy = {
  min_advance_booking_days: 1,
  operating_hours: everyDay,
}

const schedule: RequestSchedule = {
  windows: [
    { date: '2026-11-28', start_time: '08:00:00', end_time: '20:00:00' },
    { date: '2026-11-29', start_time: '08:00:00', end_time: '20:00:00' },
  ],
  publishedThrough: '2026-11-29',
}

describe('useRequestToBookForm memoization', () => {
  beforeEach(() => {
    window.sessionStorage.clear()
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-11-22T20:00:00.000Z'))
    mockNormalize.mockClear()
    mockPolicyViolation.mockClear()
    mockCreateBooking.mockReset()
  })

  afterEach(() => jest.useRealTimers())

  it('skips recomputing policy and schedule derivations when typing details or changing end time', () => {
    const { result } = renderHook(() =>
      useRequestToBookForm({ venue, venueAdminConfig: policy, schedule })
    )

    const initialOpenWindows = result.current.openWindows
    const initialStartOptions = result.current.startOptions
    const initialEndOptions = result.current.endOptions

    mockNormalize.mockClear()
    mockPolicyViolation.mockClear()

    act(() => result.current.setActivityChoice('Other'))
    act(() => result.current.setActivityOther('Pickup basketball'))
    act(() => result.current.setNotes('Ten'))
    act(() => result.current.setNotes('Ten players'))
    act(() => result.current.setPhoneInput('323-555-0199'))
    act(() => result.current.setEndTime('20:00'))

    expect(mockNormalize).not.toHaveBeenCalled()
    expect(mockPolicyViolation).not.toHaveBeenCalled()
    expect(result.current.openWindows).toBe(initialOpenWindows)
    expect(result.current.startOptions).toBe(initialStartOptions)
    expect(result.current.endOptions).toBe(initialEndOptions)
    expect(result.current.endTime).toBe('20:00')
    expect(result.current.estimatedTotal).toBe(200)
  })

  it('reuses memoized openWindows when changing date or start time within the clock window', () => {
    const { result } = renderHook(() =>
      useRequestToBookForm({ venue, venueAdminConfig: policy, schedule })
    )
    const initialOpenWindows = result.current.openWindows

    mockNormalize.mockClear()

    act(() => result.current.changeStartTime('10:00'))
    act(() => result.current.changeDate('2026-11-29'))

    expect(mockNormalize).not.toHaveBeenCalled()
    expect(result.current.openWindows).toBe(initialOpenWindows)
  })

  it('refreshes notice cutoffs when the window regains focus after time passes', () => {
    jest.setSystemTime(new Date('2026-11-23T04:00:00.000Z')) // Sunday 8 PM in Los Angeles
    const { result } = renderHook(() =>
      useRequestToBookForm({
        venue,
        venueAdminConfig: policy,
        initial: { date: '2026-11-23', startTime: '21:00', endTime: '22:00' },
      })
    )

    expect(result.current.unavailableDay).toBeNull()

    jest.setSystemTime(new Date('2026-11-23T05:00:01.000Z')) // Just past 9 PM
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })

    expect(result.current.unavailableDay).toBe('too_soon')
  })

  it('refreshes notice cutoffs when a backgrounded mobile tab becomes visible again', () => {
    jest.setSystemTime(new Date('2026-11-23T04:00:00.000Z')) // Sunday 8 PM in Los Angeles
    const { result } = renderHook(() =>
      useRequestToBookForm({
        venue,
        venueAdminConfig: policy,
        initial: { date: '2026-11-23', startTime: '21:00', endTime: '22:00' },
      })
    )

    expect(result.current.unavailableDay).toBeNull()

    jest.setSystemTime(new Date('2026-11-23T05:00:01.000Z')) // Just past 9 PM
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })

    expect(result.current.unavailableDay).toBe('too_soon')
  })

  it('refreshes stale clock on time edits once the 30-second window has elapsed', () => {
    jest.setSystemTime(new Date('2026-11-23T04:29:40.000Z')) // Sunday 8:29:40 PM in Los Angeles
    const { result } = renderHook(() =>
      useRequestToBookForm({
        venue,
        venueAdminConfig: policy,
        initial: { date: '2026-11-23', startTime: '21:00', endTime: '22:00' },
      })
    )

    expect(result.current.startOptions).toContain('21:00')

    // 30s later: 8:30:10 PM -> with 30m fill margin, 21:00 is now inside the 24h cutoff.
    jest.setSystemTime(new Date('2026-11-23T04:30:10.000Z'))
    act(() => {
      result.current.setEndTime('22:00')
    })

    expect(result.current.startOptions).toEqual(['21:00'])

    // Past 9 PM: editing the time refreshes the clock and marks the day too soon.
    jest.setSystemTime(new Date('2026-11-23T05:00:10.000Z'))
    act(() => {
      result.current.changeDate('2026-11-23')
    })

    expect(result.current.unavailableDay).toBe('too_soon')
  })

  it('re-checks the live clock on checkTime when a cutoff passes while the form is open', () => {
    jest.setSystemTime(new Date('2026-11-23T04:00:00.000Z')) // Sunday 8 PM in Los Angeles
    const { result } = renderHook(() =>
      useRequestToBookForm({
        venue,
        venueAdminConfig: policy,
        initial: { date: '2026-11-23', startTime: '21:00', endTime: '22:00' },
      })
    )

    jest.setSystemTime(new Date('2026-11-23T05:00:01.000Z')) // Just past 9 PM
    let ok = true
    act(() => {
      ok = result.current.checkTime()
    })

    expect(ok).toBe(false)
    expect(result.current.error).toBe('Choose a later date')
    expect(result.current.unavailableDay).toBe('too_soon')
  })
})
