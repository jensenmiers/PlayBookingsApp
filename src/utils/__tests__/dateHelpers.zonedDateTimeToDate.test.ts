/**
 * Pins zonedDateTimeToDate behavior so callers can share this single
 * implementation instead of keeping private copies.
 */

import { zonedDateTimeToDate } from '@/utils/dateHelpers'

const LA = 'America/Los_Angeles'

describe('zonedDateTimeToDate', () => {
  it('converts a standard-time wall clock (PST, UTC-8)', () => {
    expect(zonedDateTimeToDate('2026-01-15', '09:30:00', LA).toISOString()).toBe('2026-01-15T17:30:00.000Z')
  })

  it('converts a daylight-time wall clock (PDT, UTC-7)', () => {
    expect(zonedDateTimeToDate('2026-07-04', '18:00:00', LA).toISOString()).toBe('2026-07-05T01:00:00.000Z')
  })

  it('accepts HH:MM times', () => {
    expect(zonedDateTimeToDate('2026-01-15', '09:30', LA).toISOString()).toBe('2026-01-15T17:30:00.000Z')
  })

  it('uses the offset in effect after the spring-forward transition', () => {
    // 2026-03-08 02:00 PST -> 03:00 PDT
    expect(zonedDateTimeToDate('2026-03-08', '01:00:00', LA).toISOString()).toBe('2026-03-08T09:00:00.000Z')
    expect(zonedDateTimeToDate('2026-03-08', '05:00:00', LA).toISOString()).toBe('2026-03-08T12:00:00.000Z')
  })
})
