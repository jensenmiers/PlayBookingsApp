'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePostHog } from 'posthog-js/react'
import { useAuthModal } from '@/contexts/AuthModalContext'
import { useCreateBooking } from '@/hooks/useBookings'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { useRequestToBookAuthResume } from '@/lib/auth/useAuthResume'
import type { RequestToBookResumeState } from '@/lib/auth/authResume'
import { getBookingPolicyViolation, normalizeVenueAdminConfig } from '@/lib/venueAdminConfig'
import { getMinimumAdvanceDate } from '@/lib/venuePlanning'
import { clearRequestDraft, readRequestDraft, saveRequestDraft } from '@/lib/requestDraft'
import {
  addDaysToDateString,
  formatTime,
  getDateStringInTimeZone,
  isPastBookingStart,
  PLATFORM_TIME_ZONE,
} from '@/utils/dateHelpers'
import { minutesToTime, roundUpToGranularity, timeToMinutes } from '@/utils/slotSplitting'
import type { RequestSchedule } from '@/services/requestWindowService'
import type { OperatingHourWindow, Venue, VenueAdminConfig } from '@/types'

export type RequestToBookPolicy = Partial<Pick<
  VenueAdminConfig,
  | 'min_advance_booking_days'
  | 'min_advance_lead_time_hours'
  | 'operating_hours'
  | 'request_hint_windows'
  | 'blackout_dates'
  | 'holiday_dates'
>>

export interface RequestTimeValues {
  date: string
  startTime: string
  endTime: string
}

export const REQUEST_ACTIVITY_OPTIONS = ['Pickup run', 'Team practice', 'Private training', 'Event or party'] as const
export const OTHER_ACTIVITY = 'Other'

const isListedActivity = (value: string) => (REQUEST_ACTIVITY_OPTIONS as readonly string[]).includes(value)

const DEFAULT_START_TIME = '18:00'
const DEFAULT_DATE_SEARCH_DAYS = 14
const HINT_SEARCH_WEEKS = 8
// Keeps the offered times valid while the renter fills in the form and signs in.
const FORM_FILL_MARGIN_MS = 30 * 60 * 1000
const CLOCK_REFRESH_INTERVAL_MS = 30_000
// Used only when the venue has no operating hours configured at all.
const DEFAULT_OPEN_WINDOW = { open: 6 * 60, close: 23 * 60 }
const LAST_START_OF_DAY = 23 * 60

function pickerTime(minutes: number): string {
  return minutesToTime(minutes).slice(0, 5)
}

function toApiTime(value: string): string {
  return value.length === 5 ? `${value}:00` : value
}

function getDayOfWeek(date: string): number {
  const [year, month, day] = date.split('-').map(Number)
  return new Date(year, month - 1, day).getDay()
}

/** Minutes since midnight. Only the duration needs to be a whole number of hours. */
interface OpenWindow {
  open: number
  close: number
}

/** What decides which times the form offers: the venue's policy and its synced schedule, when there is one. */
interface RequestRules {
  config: VenueAdminConfig
  schedule: RequestSchedule | null
}

function getOperatingWindows(date: string, operatingHours: OperatingHourWindow[]): OpenWindow[] {
  if (operatingHours.length === 0) {
    return [DEFAULT_OPEN_WINDOW]
  }
  const dayOfWeek = date ? getDayOfWeek(date) : -1
  return operatingHours
    .filter((window) => window.day_of_week === dayOfWeek)
    .map((window) => ({
      open: timeToMinutes(window.start_time),
      close: timeToMinutes(window.end_time),
    }))
}

/** The synced windows up to the last synced date, and operating hours after it or when nothing is synced. */
function getOpenWindows(date: string, { config, schedule }: RequestRules): OpenWindow[] {
  const operating = getOperatingWindows(date, config.operating_hours)
  const isSynced = schedule?.publishedThrough && date <= schedule.publishedThrough
  // The server turns down times outside operating hours, so a synced window never reaches past them.
  const windows = isSynced
    ? schedule.windows
      .filter((window) => window.date === date)
      .flatMap((window) => operating.map(({ open, close }) => ({
        open: Math.max(open, timeToMinutes(window.start_time)),
        close: Math.min(close, timeToMinutes(window.end_time)),
      })))
    : operating
  return windows.filter((window) => window.close - window.open >= 60)
}

/** On-the-hour starts that leave at least an hour before closing, or the opening time when there are none. */
function getStarts({ open, close }: OpenWindow): number[] {
  const starts: number[] = []
  for (let start = Math.ceil(open / 60) * 60; start + 60 <= close; start += 60) {
    starts.push(start)
  }
  return starts.length ? starts : [open]
}

/** End times in whole hours from this start until closing. Empty when the venue is not open for it. */
function getEndTimes(date: string, start: number, rules: RequestRules): string[] {
  // A single window must cover the whole request, even when windows overlap.
  let latestClose = start
  for (const { open, close } of getOpenWindows(date, rules)) {
    if (open <= start && close > latestClose) latestClose = close
  }
  return Array.from({ length: Math.floor((latestClose - start) / 60) }, (_, index) =>
    pickerTime(start + (index + 1) * 60)
  )
}

type StartProblem = 'closed' | 'too_soon'

/** Why the server would turn down this start on an open day, or null when it would accept it. */
function getPolicyProblem(date: string, start: number, config: VenueAdminConfig, now: Date): StartProblem | null {
  const slot = { date, start_time: minutesToTime(start), end_time: minutesToTime(start + 60) }
  if (isPastBookingStart(date, slot.start_time, now)) return 'too_soon'
  const violation = getBookingPolicyViolation(slot, config, now)
  if (!violation) return null
  return violation.code === 'blackout' || violation.code === 'holiday' ? 'closed' : 'too_soon'
}

function getStartProblem(date: string, start: number, rules: RequestRules, now: Date = new Date()): StartProblem | null {
  if (!getEndTimes(date, start, rules).length) return 'closed'
  return getPolicyProblem(date, start, rules.config, now)
}

/** The starts to offer on this date, and why there are none when the day has nothing left. */
function getOfferedStarts(
  date: string,
  rules: RequestRules,
  now: Date = new Date()
): { starts: number[]; dayProblem: StartProblem | null } {
  const submitBy = new Date(now.getTime() + FORM_FILL_MARGIN_MS)
  const windows = getOpenWindows(date, rules)
  const eligible = (start: number) => !getPolicyProblem(date, start, rules.config, submitBy)
  const starts = windows.flatMap(getStarts).filter(eligible)
  if (starts.length) return { starts, dayProblem: null }

  // A later, off-hour start can still meet the notice cutoff before closing.
  const lastStarts = windows.map(({ close }) => close - 60)
  const fallback = lastStarts.filter(eligible)
  if (fallback.length) return { starts: fallback, dayProblem: null }
  // A day that has passed is too late, whether or not it had open times.
  const lastStart = lastStarts.length ? Math.max(...lastStarts) : LAST_START_OF_DAY
  return { starts: [], dayProblem: getPolicyProblem(date, lastStart, rules.config, submitBy) ?? 'closed' }
}

function getClosest(starts: number[], preferredTime: string): string | null {
  const preferred = timeToMinutes(preferredTime)
  const [closest] = [...starts].sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred))
  return closest === undefined ? null : pickerTime(closest)
}

/** The 1 hour start closest to 6 PM that the venue would accept on this date, or null when there is none. */
function getDefaultStart(date: string, rules: RequestRules, now: Date = new Date()): string | null {
  return getClosest(getOfferedStarts(date, rules, now).starts, DEFAULT_START_TIME)
}

interface Opening {
  date: string
  startTime: string
}

/** The first date with a time the venue would accept, or null when there is none soon. */
function getNextOpening(fromDate: string, rules: RequestRules, now: Date = new Date()): Opening | null {
  // Search past the synced dates too, so a fully booked schedule still leads somewhere.
  const publishedThrough = rules.schedule?.publishedThrough ?? fromDate
  const searchFrom = publishedThrough > fromDate ? publishedThrough : fromDate
  const searchUntil = addDaysToDateString(searchFrom, DEFAULT_DATE_SEARCH_DAYS)
  for (let date = fromDate; date < searchUntil; date = addDaysToDateString(date, 1)) {
    const startTime = getDefaultStart(date, rules, now)
    if (startTime) return { date, startTime }
  }
  return null
}

/**
 * The synced windows that can still be requested, each trimmed to start at the first half hour
 * that leaves enough notice.
 */
export function getRequestableWindows(
  rules: RequestRules,
  now: Date = new Date()
): Array<OpenWindow & { date: string }> {
  const submitBy = new Date(now.getTime() + FORM_FILL_MARGIN_MS)
  const dates = Array.from(new Set(rules.schedule?.windows.map(({ date }) => date)))
  return dates.flatMap((date) => getOpenWindows(date, rules).flatMap(({ open, close }) => {
    for (let start = open; start + 60 <= close; start = roundUpToGranularity(start + 1)) {
      if (!getPolicyProblem(date, start, rules.config, submitBy)) return [{ date, open: start, close }]
    }
    return []
  }))
}

/** The open time closest to one that can't be requested: the same day, then the nearest synced window. */
function getNearestOpening(
  wanted: Opening,
  fromDate: string,
  rules: RequestRules,
  now: Date = new Date(),
  requestableWindows: Array<OpenWindow & { date: string }> = getRequestableWindows(rules, now)
): Opening | null {
  const distance = (date: string) => Math.abs(Date.parse(date) - Date.parse(wanted.date))
  const syncedDates = Array.from(new Set(requestableWindows.map(({ date }) => date)))
    .sort((a, b) => distance(a) - distance(b))
  for (const date of [wanted.date, ...syncedDates]) {
    const startTime = getClosest(getOfferedStarts(date, rules, now).starts, wanted.startTime)
    if (startTime) return { date, startTime }
  }
  return getNextOpening(fromDate, rules, now)
}

function nextDateForWeekday(fromDate: string, weekday: number): string {
  const offset = (weekday - getDayOfWeek(fromDate) + 7) % 7
  return addDaysToDateString(fromDate, offset)
}

function getHintDate(
  hint: OperatingHourWindow,
  at: Date,
  today: string,
  minimumRequestDate: string,
  config: VenueAdminConfig
): string | undefined {
  // Start from tomorrow at the earliest, so a hint never lands on a time that has already passed today.
  const tomorrow = addDaysToDateString(today, 1)
  const searchFrom = minimumRequestDate > tomorrow ? minimumRequestDate : tomorrow
  const firstDate = nextDateForWeekday(searchFrom, hint.day_of_week)
  const hintStart = timeToMinutes(hint.start_time)
  const submitBy = new Date(at.getTime() + FORM_FILL_MARGIN_MS)
  return Array.from({ length: HINT_SEARCH_WEEKS }, (_, week) => addDaysToDateString(firstDate, week * 7))
    .find((hintDate) => !getPolicyProblem(hintDate, hintStart, config, submitBy))
}

function isAuthenticationError(message: string): boolean {
  const normalizedMessage = message.toLowerCase()
  return normalizedMessage.includes('authentication required')
    || normalizedMessage.includes('unauthorized')
    || normalizedMessage.includes('sign in')
}

const isTime = (value: string | undefined): value is string => Boolean(value && /^\d{2}:\d{2}$/.test(value))
const isDate = (value: string | undefined): value is string => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value))

/**
 * All state and rules for a request-to-book request, shared by the venue page card,
 * the phone bottom sheet and the desktop request page.
 */
export function useRequestToBookForm({
  venue,
  venueAdminConfig = null,
  schedule = null,
  initial,
  onResumed,
}: {
  venue: Venue
  venueAdminConfig?: RequestToBookPolicy | null
  schedule?: RequestSchedule | null
  initial?: Partial<RequestTimeValues>
  onResumed?: () => void
}) {
  const [clockNow, setClockNow] = useState(() => new Date())
  const syncClock = useCallback(() => {
    const current = new Date()
    setClockNow((prev) => (prev.getTime() === current.getTime() ? prev : current))
    return current
  }, [])
  const refreshClockIfStale = useCallback(() => {
    const current = new Date()
    setClockNow((prev) => {
      const elapsed = current.getTime() - prev.getTime()
      return elapsed < 0 || elapsed >= CLOCK_REFRESH_INTERVAL_MS ? current : prev
    })
  }, [])

  useEffect(() => {
    const onFocus = () => {
      syncClock()
    }
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        syncClock()
      }
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [syncClock])

  const today = useMemo(() => getDateStringInTimeZone(clockNow, PLATFORM_TIME_ZONE), [clockNow])
  const minimumRequestDate = useMemo(
    () => getMinimumAdvanceDate(today, venueAdminConfig),
    [today, venueAdminConfig]
  )
  const config = useMemo(
    () => normalizeVenueAdminConfig(venue.id, venueAdminConfig),
    [venue.id, venueAdminConfig]
  )
  const rules = useMemo<RequestRules>(() => ({ config, schedule }), [config, schedule])

  const { user } = useCurrentUser()
  const posthog = usePostHog()
  const createBooking = useCreateBooking()
  const { openAuthModal } = useAuthModal()

  const [submitted, setSubmitted] = useState(false)
  const [defaults] = useState(() => {
    // A shared date is kept even when it can no longer be requested, so the renter chooses what replaces it.
    const { date, startTime } = isDate(initial?.date)
      ? { date: initial.date, startTime: getDefaultStart(initial.date, rules, clockNow) }
      : getNextOpening(minimumRequestDate, rules, clockNow) ?? { date: minimumRequestDate, startTime: null }
    return { date, startTime: isTime(initial?.startTime) ? initial.startTime : startTime ?? DEFAULT_START_TIME }
  })
  const [date, setDate] = useState(defaults.date)
  const [startTime, setStartTime] = useState(defaults.startTime)
  const [endTime, setEndTime] = useState(
    isTime(initial?.endTime) ? initial.endTime : pickerTime(timeToMinutes(defaults.startTime) + 60)
  )
  const [activityChoice, setActivityChoice] = useState('')
  const [activityOther, setActivityOther] = useState('')
  const [notes, setNotes] = useState('')
  const [phoneInput, setPhoneInput] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Until the renter types, the field shows the phone saved on their profile.
  const phone = phoneInput ?? user?.phone ?? ''
  const activity = activityChoice === OTHER_ACTIVITY ? activityOther.trim() : activityChoice
  const startMinutes = timeToMinutes(startTime)
  const hours = (timeToMinutes(endTime) - startMinutes) / 60
  const estimatedTotal = hours > 0 ? venue.hourly_rate * hours : 0

  const { starts, dayProblem } = useMemo(
    () => (date ? getOfferedStarts(date, rules, clockNow) : { starts: [], dayProblem: null }),
    [date, rules, clockNow]
  )
  const { startProblem, endOptions } = useMemo(() => {
    if (!date) return { startProblem: 'closed' as StartProblem, endOptions: [] as string[] }
    const availableEnds = getEndTimes(date, startMinutes, rules)
    if (!availableEnds.length) return { startProblem: 'closed' as StartProblem, endOptions: [] as string[] }
    const problem = getPolicyProblem(date, startMinutes, rules.config, clockNow)
    return problem
      ? { startProblem: problem, endOptions: [] as string[] }
      : { startProblem: null, endOptions: availableEnds }
  }, [date, startMinutes, rules, clockNow])
  // Keep the usual on-the-hour choices and include the current start while the server would accept it.
  const startOptions = useMemo(() => {
    const options = new Set(starts.map(pickerTime))
    if (!startProblem) options.add(startTime)
    return Array.from(options).sort()
  }, [starts, startProblem, startTime])
  const unavailableDay = startOptions.length ? null : dayProblem
  const outsideOpenHours = Boolean(date) && !unavailableDay
    && (startProblem === 'closed' || (!startProblem && endTime > endOptions[endOptions.length - 1]))
  const openWindows = useMemo(() => getRequestableWindows(rules, clockNow), [rules, clockNow])
  const nextOpening = useMemo(
    () => (
      date && (unavailableDay || startProblem || outsideOpenHours)
        ? getNearestOpening({ date, startTime }, minimumRequestDate, rules, clockNow, openWindows)
        : null
    ),
    [date, unavailableDay, startProblem, outsideOpenHours, startTime, minimumRequestDate, rules, clockNow, openWindows]
  )
  const publishedThrough = schedule?.publishedThrough ?? null
  // A schedule that failed to load is null, so it is never reported as unpublished.
  const scheduleNotPublished = Boolean(schedule && date) && !unavailableDay
    && (!publishedThrough || date > publishedThrough)

  const resumeState = (): RequestToBookResumeState => ({
    type: 'request-to-book',
    venueId: venue.id,
    date,
    startTime,
    endTime,
    activity,
    notes: notes.trim(),
    phone: phone.trim(),
  })

  // Saved together, so a reload never pairs a kept date with a default time.
  const chooseTime = (changes: Partial<RequestTimeValues>) => {
    const chosen = { date, startTime, endTime, ...changes }
    setDate(chosen.date)
    setStartTime(chosen.startTime)
    setEndTime(chosen.endTime)
    saveRequestDraft(venue.id, chosen)
    refreshClockIfStale()
  }

  // Saved as the renter types. An effect watching these fields would save the empty form before it is restored.
  const changeActivityChoice = (value: string) => {
    setActivityChoice(value)
    saveRequestDraft(venue.id, { activityChoice: value })
  }

  const changeActivityOther = (value: string) => {
    setActivityOther(value)
    saveRequestDraft(venue.id, { activityOther: value })
  }

  const changeNotes = (value: string) => {
    setNotes(value)
    saveRequestDraft(venue.id, { notes: value })
  }

  const changePhone = (value: string) => {
    setPhoneInput(value)
    saveRequestDraft(venue.id, { phone: value })
  }

  const hasInitialTime = Boolean(initial)

  // Runs after mount to match the server's HTML, and before the sign-in restore below so that one wins.
  useEffect(() => {
    const draft = readRequestDraft(venue.id)
    if (draft.activityChoice && (isListedActivity(draft.activityChoice) || draft.activityChoice === OTHER_ACTIVITY)) {
      setActivityChoice(draft.activityChoice)
    }
    if (draft.activityOther) setActivityOther(draft.activityOther)
    if (draft.notes) setNotes(draft.notes)
    if (draft.phone) setPhoneInput(draft.phone)
    // The request page takes its time from the address instead.
    if (!hasInitialTime && isDate(draft.date) && isTime(draft.startTime) && isTime(draft.endTime)) {
      setDate(draft.date)
      setStartTime(draft.startTime)
      setEndTime(draft.endTime)
    }
  }, [venue.id, hasInitialTime])

  const handleResumeRequest = useCallback((state: RequestToBookResumeState) => {
    setDate(state.date)
    setStartTime(state.startTime)
    setEndTime(state.endTime)
    if (isListedActivity(state.activity)) {
      setActivityChoice(state.activity)
      saveRequestDraft(venue.id, { activityChoice: state.activity })
    } else if (state.activity) {
      setActivityChoice(OTHER_ACTIVITY)
      setActivityOther(state.activity)
      saveRequestDraft(venue.id, { activityChoice: OTHER_ACTIVITY, activityOther: state.activity })
    }
    setNotes(state.notes)
    // The phone is left out: it can be the one from the profile.
    saveRequestDraft(venue.id, {
      date: state.date, startTime: state.startTime, endTime: state.endTime, notes: state.notes,
    })
    if (state.phone) setPhoneInput(state.phone)
    setError(null)
    // A time that is now too soon has to be changed first, so stay on the time fields.
    const liveNow = syncClock()
    if (!getStartProblem(state.date, timeToMinutes(state.startTime), rules, liveNow)) onResumed?.()
  }, [onResumed, rules, syncClock, venue.id])

  useRequestToBookAuthResume({
    venueId: venue.id,
    onResume: handleResumeRequest,
  })

  /** Moves the request and keeps the chosen length (1 hour by default), ending no later than closing time. */
  const moveTo = (nextDate: string, nextStart: string) => {
    const options = getEndTimes(nextDate, timeToMinutes(nextStart), rules)
    if (!options.length) return
    const duration = Number.isInteger(hours) && hours > 0 ? hours : 1
    chooseTime({
      date: nextDate,
      startTime: nextStart,
      endTime: options[Math.min(duration, options.length) - 1],
    })
    setError(null)
  }

  const changeStartTime = (value: string) => moveTo(date, value)

  const changeDate = (value: string) => {
    chooseTime({ date: value })
    setError(null)
  }

  const applyNextOpening = () => {
    if (nextOpening) moveTo(nextOpening.date, nextOpening.startTime)
  }

  const applyWindow = (window: OpenWindow & { date: string }) => {
    const start = getClosest(getStarts(window), DEFAULT_START_TIME)
    if (start) moveTo(window.date, start)
  }

  // The synced schedule replaces the usual hours, which can point at days it does not have.
  const hintWindows = useMemo(
    () => (
      publishedThrough
        ? []
        : (venueAdminConfig?.request_hint_windows ?? []).filter((hint) =>
            getHintDate(hint, clockNow, today, minimumRequestDate, config)
          )
    ),
    [publishedThrough, venueAdminConfig, clockNow, today, minimumRequestDate, config]
  )

  const applyHint = (hint: OperatingHourWindow) => {
    const liveNow = syncClock()
    const liveToday = getDateStringInTimeZone(liveNow, PLATFORM_TIME_ZONE)
    const liveMinimumRequestDate = getMinimumAdvanceDate(liveToday, venueAdminConfig)
    const acceptedDate = getHintDate(hint, liveNow, liveToday, liveMinimumRequestDate, config)
    if (!acceptedDate) return
    chooseTime({
      date: acceptedDate,
      startTime: hint.start_time.slice(0, 5),
      endTime: hint.end_time.slice(0, 5),
    })
    setError(null)
    posthog.capture('request_hint_tapped', { venue_id: venue.id, day_of_week: hint.day_of_week })
  }

  const getTimeError = (at: Date): string | null => {
    if (!date) return 'Choose a date'
    // Checked again on tap: the cutoff may have passed since the last render.
    const problem = getStartProblem(date, startMinutes, rules, at)
    const currentDayProblem = problem && getOfferedStarts(date, rules, at).dayProblem
    if (currentDayProblem) return currentDayProblem === 'too_soon' ? 'Choose a later date' : 'Choose another date'
    if (problem === 'too_soon') return 'Choose a later start time'
    if (problem) return 'Choose a start time when the venue is open'
    if (!getEndTimes(date, startMinutes, rules).includes(endTime)) return `Pick an end time after ${formatTime(startTime)}`
    return null
  }

  /** Checks the date and times only, for the venue page card's "Request a time" step. */
  const checkTime = (): boolean => {
    const timeError = getTimeError(syncClock())
    setError(timeError)
    return !timeError
  }

  const submit = async (): Promise<boolean> => {
    const validationError = getTimeError(syncClock())
      || (!activity ? (activityChoice === OTHER_ACTIVITY ? 'Describe what you are planning' : 'Choose what you are planning') : null)
    if (validationError) {
      setError(validationError)
      return false
    }
    setError(null)

    if (!user) {
      openAuthModal({
        entryMode: 'login',
        contextMessage: 'Sign in to send your request',
        resumeState: resumeState(),
      })
      return false
    }

    if (!phone.trim()) {
      setError('Add a phone number so the venue can reach you')
      return false
    }

    const result = await createBooking.createBooking({
      venue_id: venue.id,
      date,
      start_time: toApiTime(startTime),
      end_time: toApiTime(endTime),
      recurring_type: 'none',
      activity,
      phone: phone.trim(),
      notes: notes.trim() || undefined,
    })

    if (result.error) {
      if (isAuthenticationError(result.error)) {
        openAuthModal({
          entryMode: 'login',
          contextMessage: 'Sign in to send your request',
          resumeState: resumeState(),
        })
        return false
      }
      setError(result.error)
      return false
    }

    if (!result.data) return false

    clearRequestDraft()
    posthog.capture('booking_request_submitted', {
      venue_id: venue.id,
      activity,
      duration_hours: hours,
      estimated_total: estimatedTotal,
    })
    setSubmitted(true)
    return true
  }

  return {
    user,
    submitted,
    sending: createBooking.loading,
    minimumRequestDate,
    hintWindows,
    openWindows,
    applyWindow,
    scheduleNotPublished,
    date,
    changeDate,
    startTime,
    changeStartTime,
    endTime,
    setEndTime: (value: string) => chooseTime({ endTime: value }),
    startOptions,
    endOptions,
    startProblem,
    unavailableDay,
    outsideOpenHours,
    nextOpening,
    applyNextOpening,
    activityChoice,
    setActivityChoice: changeActivityChoice,
    activityOther,
    setActivityOther: changeActivityOther,
    activity,
    notes,
    setNotes: changeNotes,
    phone,
    setPhoneInput: changePhone,
    hours,
    estimatedTotal,
    error,
    applyHint,
    checkTime,
    submit,
  }
}

export type RequestToBookForm = ReturnType<typeof useRequestToBookForm>
