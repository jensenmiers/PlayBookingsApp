/**
 * Date manipulation utilities for booking system
 */

import { BUSINESS_RULES } from '@/types'

// Booking dates and times are Los Angeles wall times. Same value as PLATFORM_TIME_ZONE in
// '@/lib/venueAdminConfig', which imports this file and so can't be imported here.
const BOOKING_TIME_ZONE = 'America/Los_Angeles'

/**
 * Parse a date string (YYYY-MM-DD) as local midnight, avoiding UTC parsing issues
 */
export function parseLocalDate(dateStr: string): Date {
  const [year, month, day] = dateStr.split('-').map(Number)
  return new Date(year, month - 1, day) // month is 0-indexed
}

/**
 * Check if a booking date is within the advance booking window
 */
export function isWithinAdvanceWindow(
  date: Date | string,
  maxAdvanceDays: number = BUSINESS_RULES.MAX_ADVANCE_BOOKING_DAYS
): boolean {
  // Parse date string as local date to avoid UTC timezone shift
  const bookingDate = typeof date === 'string' ? parseLocalDate(date) : new Date(date)
  bookingDate.setHours(0, 0, 0, 0)
  
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  
  const maxDate = new Date(today)
  maxDate.setDate(maxDate.getDate() + maxAdvanceDays)
  
  return bookingDate >= today && bookingDate <= maxDate
}

/**
 * Check if cancellation is within the allowed window (48 hours before booking)
 */
export function isWithinCancellationWindow(
  bookingDate: Date | string,
  hoursBefore: number = BUSINESS_RULES.CANCELLATION_NOTICE_HOURS
): boolean {
  const date = typeof bookingDate === 'string' ? new Date(bookingDate) : bookingDate
  const now = new Date()
  const cancellationDeadline = new Date(date)
  cancellationDeadline.setHours(cancellationDeadline.getHours() - hoursBefore)
  
  return now < cancellationDeadline
}

/**
 * Get detailed cancellation info including refund eligibility
 */
export interface CancellationInfo {
  canCancel: boolean
  eligibleForRefund: boolean
  hoursUntilBooking: number
  refundDeadline: Date
}

export function getCancellationInfo(
  bookingDate: Date | string,
  bookingStartTime?: string,
  hoursBefore: number = BUSINESS_RULES.CANCELLATION_NOTICE_HOURS
): CancellationInfo {
  const bookingDateTime = typeof bookingDate === 'string' && bookingStartTime
    ? timeStringToDate(bookingDate, bookingStartTime)
    : new Date(bookingDate)

  // If start time is provided with a Date, set the hours
  if (bookingStartTime && typeof bookingDate !== 'string') {
    const [hours, minutes] = bookingStartTime.split(':').map(Number)
    bookingDateTime.setHours(hours, minutes || 0, 0, 0)
  }
  
  const now = new Date()
  const refundDeadline = new Date(bookingDateTime)
  refundDeadline.setHours(refundDeadline.getHours() - hoursBefore)
  
  const hoursUntilBooking = (bookingDateTime.getTime() - now.getTime()) / (1000 * 60 * 60)
  const eligibleForRefund = now < refundDeadline
  
  // Can always cancel if booking hasn't started yet
  const canCancel = now < bookingDateTime
  
  return {
    canCancel,
    eligibleForRefund,
    hoursUntilBooking,
    refundDeadline,
  }
}

/**
 * Format booking date for display
 */
export function formatBookingDate(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date
  return d.toISOString().split('T')[0]
}

/**
 * Calculate duration in hours between two times
 */
export function calculateDuration(startTime: string, endTime: string): number {
  const [startHours, startMinutes] = startTime.split(':').map(Number)
  const [endHours, endMinutes] = endTime.split(':').map(Number)
  
  const start = startHours * 60 + startMinutes
  const end = endHours * 60 + endMinutes
  
  return (end - start) / 60
}

/**
 * Check if a date is in the past
 */
export function isPastDate(date: Date | string): boolean {
  const d = typeof date === 'string' ? new Date(date) : date
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  d.setHours(0, 0, 0, 0)
  return d < today
}

/**
 * Add days to a date
 */
export function addDays(date: Date | string, days: number): Date {
  const d = typeof date === 'string' ? new Date(date) : date
  const result = new Date(d)
  result.setDate(result.getDate() + days)
  return result
}

/**
 * Add months to a date
 */
export function addMonths(date: Date | string, months: number): Date {
  const d = typeof date === 'string' ? new Date(date) : date
  const result = new Date(d)
  result.setMonth(result.getMonth() + months)
  return result
}

/**
 * Format time for display (12-hour, e.g. "2:00 PM")
 * Accepts HH:MM or HH:MM:SS.
 */
export function formatTime(time: string): string {
  const parts = time.split(':')
  const hours = parseInt(parts[0], 10)
  const minutes = parseInt(parts[1], 10) || 0
  const date = new Date(2000, 0, 1, hours, minutes, 0, 0)
  return date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  })
}

/**
 * Get the next top-of-hour time (rounded up)
 * Example: 2:15 PM -> 3:00 PM, 2:00 PM -> 2:00 PM
 */
export function getNextTopOfHour(): Date {
  const now = new Date()
  const nextHour = new Date(now)
  nextHour.setHours(now.getHours() + 1)
  nextHour.setMinutes(0, 0, 0)
  return nextHour
}

/**
 * Normalize HH:MM to HH:MM:SS; HH:MM:SS and any other value are returned unchanged
 */
export function normalizeTime(value: string): string {
  if (/^\d{2}:\d{2}:\d{2}$/.test(value)) return value
  if (/^\d{2}:\d{2}$/.test(value)) return `${value}:00`
  return value
}

/**
 * Convert a booking date + time (Los Angeles wall time) to an absolute Date,
 * whatever the timezone of the server or browser running this.
 */
export function timeStringToDate(dateStr: string, timeStr: string): Date {
  return zonedDateTimeToDate(dateStr, timeStr, BOOKING_TIME_ZONE)
}

/**
 * Check if booking start datetime is in the past
 */
export function isPastBookingStart(dateStr: string, timeStr: string, now: Date = new Date()): boolean {
  return timeStringToDate(dateStr, timeStr) < now
}

function getTimeZoneOffsetMs(timeZone: string, date: Date): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date)

  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value || '0')
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second')
  )

  return asUtc - date.getTime()
}

/**
 * Convert a wall-clock date + time in `timeZone` to an absolute Date.
 * Matches Postgres `(date + time) AT TIME ZONE timeZone`.
 */
export function zonedDateTimeToDate(dateStr: string, timeStr: string, timeZone: string): Date {
  const [year, month, day] = dateStr.split('-').map(Number)
  const normalizedTime = /^\d{2}:\d{2}$/.test(timeStr) ? `${timeStr}:00` : timeStr
  const [hours, minutes, seconds] = normalizedTime.split(':').map(Number)

  let utcMs = Date.UTC(year, month - 1, day, hours, minutes, seconds || 0)
  for (let index = 0; index < 2; index += 1) {
    const offset = getTimeZoneOffsetMs(timeZone, new Date(utcMs))
    utcMs = Date.UTC(year, month - 1, day, hours, minutes, seconds || 0) - offset
  }

  return new Date(utcMs)
}

export function getDateStringInTimeZone(date: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)

  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value || '0')
  const year = get('year')
  const month = get('month')
  const day = get('day')

  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

export function addDaysToDateString(dateStr: string, days: number): string {
  const date = parseLocalDate(dateStr)
  date.setDate(date.getDate() + days)
  const y = date.getFullYear()
  const m = date.getMonth() + 1
  const d = date.getDate()
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}
