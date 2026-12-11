/**
 * Pins normalizeTime behavior so callers can share this single
 * implementation instead of keeping private copies.
 */

import { normalizeTime } from '@/utils/dateHelpers'

describe('normalizeTime', () => {
  it('adds :00 seconds to HH:MM', () => {
    expect(normalizeTime('09:30')).toBe('09:30:00')
  })

  it('keeps HH:MM:SS as is', () => {
    expect(normalizeTime('18:45:00')).toBe('18:45:00')
  })

  it('returns anything else unchanged', () => {
    expect(normalizeTime('')).toBe('')
    expect(normalizeTime('9:30')).toBe('9:30')
    expect(normalizeTime('noon')).toBe('noon')
  })
})
