import { StrictMode } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { AuthModalProvider } from '../AuthModalContext'
import { AuthModal } from '@/components/auth/auth-modal'
import { persistAuthResumeState, type RequestToBookResumeState } from '@/lib/auth/authResume'
import { RequestToBookPanel } from '@/components/venue/request-to-book-panel'
import { RequestToBookPage } from '@/components/venue/request-to-book/request-to-book-page'
import type { Venue } from '@/types'
import { navigateToUrl, replaceUrl } from '@/lib/auth/clientNavigation'

let mockAuth = { user: null as null | { id: string }, loading: true }
jest.mock('@/hooks/useCurrentUser', () => ({ useCurrentUser: () => mockAuth }))
jest.mock('@/lib/auth/clientNavigation', () => ({ navigateToUrl: jest.fn(), replaceUrl: jest.fn() }))

const draft: RequestToBookResumeState = {
  type: 'request-to-book', venueId: 'fpch', date: '2026-12-29',
  startTime: '17:00', endTime: '19:00', activity: 'Team practice', notes: 'Bring pinnies', phone: '',
}
const venue = '/venue/first-presbyterian-church-of-hollywood'
const desktop = venue + '/request?date=2026-12-29&start=17%3A00&end=19%3A00'
const fpch = { id: 'fpch', name: 'FPCH', hourly_rate: 100 } as Venue
const mockCreateBooking = jest.fn()
jest.mock('@/hooks/useBookings', () => ({
  useCreateBooking: () => ({ createBooking: mockCreateBooking, loading: false }),
}))
jest.mock('next/navigation', () => ({ usePathname: () => location.pathname, useRouter: () => ({}) }))
jest.mock('posthog-js/react', () => ({ usePostHog: () => ({ capture: jest.fn() }) }))

function expectDraft() {
  expect(screen.getByLabelText('Date')).toHaveValue(draft.date)
  expect(screen.getByLabelText('Start time')).toHaveValue(draft.startTime)
  expect(screen.getByLabelText('End time')).toHaveValue(draft.endTime)
  expect(screen.getByLabelText('What are you planning?')).toHaveValue(draft.activity)
  expect(screen.getByLabelText('Note for the venue (optional)')).toHaveValue(draft.notes)
  expect(document.querySelector('[aria-label="Length"] button[aria-pressed="true"]')).toHaveTextContent('2 hours')
  expect(sessionStorage.getItem('play-bookings-auth-resume')).toBeNull()
  expect(mockCreateBooking).not.toHaveBeenCalled()
}

afterEach(() => { jest.useRealTimers() })

beforeEach(() => {
  jest.useFakeTimers()
  jest.setSystemTime(new Date('2026-12-22T20:00:00Z'))
  jest.clearAllMocks()
  sessionStorage.clear()
  history.replaceState(null, '', '/search')
  mockAuth = { user: null, loading: true }
})

it.each([desktop, venue])('restores the complete draft once after sign-in lands on search for %s', returnTo => {
  persistAuthResumeState({ returnTo, resumeState: draft })
  const page = render(<AuthModalProvider>{null}</AuthModalProvider>)
  expect(replaceUrl).not.toHaveBeenCalled()
  mockAuth = { user: { id: 'renter' }, loading: false }
  page.rerender(<AuthModalProvider>{null}</AuthModalProvider>)
  expect(replaceUrl).toHaveBeenCalledWith(returnTo)
  history.replaceState(null, '', returnTo)
  page.rerender(
    <AuthModalProvider>
      {returnTo === desktop
        ? <RequestToBookPage venue={fpch} venueSlug="first-presbyterian-church-of-hollywood" />
        : <RequestToBookPanel venue={fpch} />}
    </AuthModalProvider>
  )
  if (returnTo === venue) expect(screen.getByRole('dialog')).toBeVisible()
  expectDraft()
})

it.each([desktop, venue])('keeps the draft when %s redraws while Google is loading', async returnTo => {
  history.replaceState(null, '', returnTo)
  mockAuth = { user: null, loading: false }
  // A new element each time, so every rerender reaches the form as the venue page's clock does.
  const page = () => (
    <AuthModalProvider>
      {returnTo === desktop
        ? <RequestToBookPage venue={fpch} venueSlug="first-presbyterian-church-of-hollywood" />
        : <RequestToBookPanel venue={fpch} />}
      <AuthModal />
    </AuthModalProvider>
  )
  const { rerender } = render(page())
  if (returnTo === venue) fireEvent.click(screen.getByRole('button', { name: 'Request a time' }))
  fireEvent.change(screen.getByLabelText('What are you planning?'), { target: { value: draft.activity } })
  fireEvent.click(screen.getByRole('button', { name: 'Send request' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Continue with Google' }))
  expect(navigateToUrl).toHaveBeenCalled()

  rerender(page())
  expect(JSON.parse(sessionStorage.getItem('play-bookings-auth-resume') ?? 'null')).toMatchObject({
    returnTo, resumeState: { type: 'request-to-book', activity: draft.activity },
  })
})

it('preserves the draft while signing in by email', () => {
  persistAuthResumeState({ returnTo: desktop, resumeState: draft })
  history.replaceState(null, '', '/auth/login?returnTo=' + encodeURIComponent(desktop))
  const page = render(<AuthModalProvider>{null}</AuthModalProvider>)
  history.replaceState(null, '', desktop)
  mockAuth = { user: { id: 'renter' }, loading: false }
  page.rerender(<AuthModalProvider><RequestToBookPage venue={fpch} venueSlug="fpch" /></AuthModalProvider>)
  expectDraft()
})

it.each([
  ['a failed Google sign-in', '/auth/login?error=OAuth+failed'],
  ['opening the create-account page', '/auth/register?returnTo=' + encodeURIComponent(desktop)],
  ['confirming a new account in the same tab', '/auth/complete-profile?next=' + encodeURIComponent(desktop)],
])('preserves the draft after %s', (_, authPage) => {
  persistAuthResumeState({ returnTo: desktop, resumeState: draft })
  history.replaceState(null, '', authPage)
  mockAuth = { user: null, loading: false }
  const page = render(<AuthModalProvider>{null}</AuthModalProvider>)
  // A sign-in that loses its return address finishes on search.
  history.replaceState(null, '', '/search')
  mockAuth = { user: { id: 'renter' }, loading: false }
  page.rerender(<AuthModalProvider>{null}</AuthModalProvider>)
  expect(replaceUrl).toHaveBeenCalledWith(desktop)
})

it('drops the draft when signing in for another page', () => {
  persistAuthResumeState({ returnTo: desktop, resumeState: draft })
  history.replaceState(null, '', '/auth/login?returnTo=%2Fmy-bookings')
  mockAuth = { user: null, loading: false }
  render(<AuthModalProvider>{null}</AuthModalProvider>)
  expect(sessionStorage.getItem('play-bookings-auth-resume')).toBeNull()
})

it('restores the request from sign-in over older saved details, and keeps it after a reload', () => {
  sessionStorage.setItem('play-bookings-request-draft', JSON.stringify({
    venueId: 'fpch', activityChoice: 'Pickup run', notes: 'Older message',
  }))
  persistAuthResumeState({ returnTo: desktop, resumeState: draft })
  history.replaceState(null, '', desktop)
  mockAuth = { user: { id: 'renter' }, loading: false }
  const page = (
    <StrictMode>
      <AuthModalProvider>
        <RequestToBookPage
          venue={fpch}
          venueSlug="fpch"
          initial={{ date: draft.date, startTime: draft.startTime, endTime: draft.endTime }}
        />
      </AuthModalProvider>
    </StrictMode>
  )
  const { unmount } = render(page)
  expectDraft()
  unmount()
  render(page)
  expectDraft()
})

it('still shows a working form when the browser blocks storage', () => {
  const blocked = jest.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
    throw new Error('SecurityError')
  })
  try {
    render(<AuthModalProvider><RequestToBookPage venue={fpch} venueSlug="fpch" /></AuthModalProvider>)
    fireEvent.change(screen.getByLabelText('Note for the venue (optional)'), { target: { value: 'Ten players' } })
    expect(screen.getByLabelText('Note for the venue (optional)')).toHaveValue('Ten players')
  } finally {
    blocked.mockRestore()
  }
})

describe('with the synced schedule', () => {
  const restore = (windows: Array<{ date: string; start_time: string; end_time: string }>) => {
    persistAuthResumeState({ returnTo: desktop, resumeState: draft })
    history.replaceState(null, '', desktop)
    mockAuth = { user: { id: 'renter' }, loading: false }
    render(
      <AuthModalProvider>
        <RequestToBookPage venue={fpch} venueSlug="fpch" schedule={{ windows, publishedThrough: '2026-12-30' }} />
      </AuthModalProvider>
    )
  }

  it('restores a draft that still fits its open window', () => {
    restore([{ date: '2026-12-29', start_time: '08:00:00', end_time: '20:00:00' }])
    expectDraft()
    expect(screen.queryByRole('button', { name: /^Use / })).not.toBeInTheDocument()
  })

  it('keeps the details and offers the nearest open time when the window closed during sign-in', () => {
    restore([{ date: '2026-12-30', start_time: '08:00:00', end_time: '20:00:00' }])
    fireEvent.click(screen.getByRole('button', { name: 'Use Wed, Dec 30, 2026 at 5:00 PM' }))
    expect(screen.getByLabelText('Date')).toHaveValue('2026-12-30')
    expect(screen.getByLabelText('End time')).toHaveValue('19:00')
    expect(screen.getByLabelText('What are you planning?')).toHaveValue(draft.activity)
    expect(screen.getByLabelText('Note for the venue (optional)')).toHaveValue(draft.notes)
  })
})

it.each(['//example.org', '/venues', '/venue/../search'])('ignores invalid destinations like %s', returnTo => {
  persistAuthResumeState({ returnTo, resumeState: draft })
  mockAuth = { user: { id: 'renter' }, loading: false }
  render(<AuthModalProvider>{null}</AuthModalProvider>)
  expect(replaceUrl).not.toHaveBeenCalled()
})

it('does not redirect a signed-out search visitor', () => {
  persistAuthResumeState({ returnTo: venue, resumeState: draft })
  mockAuth = { user: null, loading: false }
  render(<AuthModalProvider>{null}</AuthModalProvider>)
  expect(replaceUrl).not.toHaveBeenCalled()
  expect(sessionStorage.getItem('play-bookings-auth-resume')).toBeNull()
})

it('does not reopen an abandoned request after the sign-in window', () => {
  persistAuthResumeState({ returnTo: venue, resumeState: draft })
  jest.advanceTimersByTime(11 * 60 * 1000)
  mockAuth = { user: { id: 'renter' }, loading: false }
  render(<AuthModalProvider>{null}</AuthModalProvider>)
  expect(replaceUrl).not.toHaveBeenCalled()
  expect(sessionStorage.getItem('play-bookings-auth-resume')).toBeNull()
})
