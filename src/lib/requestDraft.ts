import { clearRequestToBookResumeState } from '@/lib/auth/authResume'

const REQUEST_DRAFT_STORAGE_KEY = 'play-bookings-request-draft'

/** What a renter chose and typed in the request-to-book form, kept in this tab so a reload does not lose it. */
interface RequestDraft {
  date?: string
  startTime?: string
  endTime?: string
  activityChoice?: string
  activityOther?: string
  notes?: string
  phone?: string
}

/** The details saved for this venue. Empty when there are none, or when they are malformed or for another venue. */
export function readRequestDraft(venueId: string): RequestDraft {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(REQUEST_DRAFT_STORAGE_KEY) ?? 'null')
    if (saved?.venueId !== venueId) return {}
    const { date, startTime, endTime, activityChoice, activityOther, notes, phone } = saved
    const draft = { date, startTime, endTime, activityChoice, activityOther, notes, phone }
    const isValid = Object.values(draft).every((value) => value === undefined || typeof value === 'string')
    return isValid ? draft : {}
  } catch {
    return {}
  }
}

/** Saves only the fields that changed, so a profile phone or an untouched field is never written. */
export function saveRequestDraft(venueId: string, changes: RequestDraft): void {
  try {
    window.sessionStorage.setItem(
      REQUEST_DRAFT_STORAGE_KEY,
      JSON.stringify({ ...readRequestDraft(venueId), ...changes, venueId })
    )
  } catch {
    // The browser blocks storage. The form still works; its details just won't survive a reload.
  }
}

export function clearRequestDraft(): void {
  try {
    window.sessionStorage.removeItem(REQUEST_DRAFT_STORAGE_KEY)
  } catch {
    // Blocked storage has nothing to clear.
  }
}

/** Keeps the next person to sign in on this tab from seeing, or sending, the last person's phone. */
export function clearRequestsOnSignOut(): void {
  clearRequestDraft()
  clearRequestToBookResumeState()
}
