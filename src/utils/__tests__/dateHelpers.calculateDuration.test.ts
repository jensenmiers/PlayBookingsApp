/**
 * Pins calculateDuration behavior so callers can share this single
 * implementation instead of keeping private copies.
 */

import { calculateDuration } from '@/utils/dateHelpers'

describe('calculateDuration', () => {
  it('returns whole hours between two HH:MM:SS times', () => {
    expect(calculateDuration('14:00:00', '16:00:00')).toBe(2)
  })

  it('returns fractional hours and accepts HH:MM', () => {
    expect(calculateDuration('09:30', '11:00')).toBe(1.5)
    expect(calculateDuration('18:00:00', '18:45:00')).toBe(0.75)
  })
})
