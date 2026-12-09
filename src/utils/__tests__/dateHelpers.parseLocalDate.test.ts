/**
 * Pins parseLocalDate behavior so callers can share this single
 * implementation instead of keeping private copies.
 */

import { parseLocalDate } from '@/utils/dateHelpers'

describe('parseLocalDate', () => {
  it('parses YYYY-MM-DD as local midnight on that calendar day', () => {
    const date = parseLocalDate('2026-03-08')
    expect(date.getFullYear()).toBe(2026)
    expect(date.getMonth()).toBe(2)
    expect(date.getDate()).toBe(8)
    expect(date.getHours()).toBe(0)
    expect(date.getMinutes()).toBe(0)
  })

  it('does not shift the day the way UTC parsing of new Date(str) can', () => {
    expect(parseLocalDate('2026-01-01').getDate()).toBe(1)
    expect(parseLocalDate('2026-12-31').getDate()).toBe(31)
  })
})
