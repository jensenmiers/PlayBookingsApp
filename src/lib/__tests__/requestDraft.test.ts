import { persistAuthResumeState, type AuthResumeState } from '@/lib/auth/authResume'
import { clearRequestsOnSignOut, saveRequestDraft } from '../requestDraft'

const DRAFT_KEY = 'play-bookings-request-draft'
const AUTH_RESUME_KEY = 'play-bookings-auth-resume'
const times = { venueId: 'venue-1', date: '2026-12-29', startTime: '17:00', endTime: '18:00' }

describe('clearRequestsOnSignOut', () => {
  beforeEach(() => window.sessionStorage.clear())

  const saveSignInState = (resumeState: AuthResumeState) =>
    persistAuthResumeState({ returnTo: '/venue/church', resumeState })

  it('forgets the typed details and the request saved for sign-in, which both hold a phone', () => {
    saveRequestDraft('venue-1', { phone: '323-555-0199' })
    saveSignInState({ ...times, type: 'request-to-book', activity: 'Pickup run', notes: '', phone: '323-555-0199' })

    clearRequestsOnSignOut()

    expect(window.sessionStorage.getItem(DRAFT_KEY)).toBeNull()
    expect(window.sessionStorage.getItem(AUTH_RESUME_KEY)).toBeNull()
  })

  it('leaves other kinds of booking saved for sign-in alone', () => {
    saveSignInState({ ...times, type: 'create-booking-form', recurringType: 'none', notes: '' })

    clearRequestsOnSignOut()

    expect(window.sessionStorage.getItem(AUTH_RESUME_KEY)).not.toBeNull()
  })

  it('does not stop sign-out when the browser blocks storage', () => {
    const blocked = jest.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new Error('SecurityError')
    })
    try {
      expect(clearRequestsOnSignOut).not.toThrow()
    } finally {
      blocked.mockRestore()
    }
  })
})
