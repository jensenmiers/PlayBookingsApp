import { getCancellationInfo, isPastBookingStart, timeStringToDate } from '../dateHelpers'

// Booking date + time values are Los Angeles wall times. These must hold whatever the
// host timezone is: UTC on the server, or a renter's browser outside LA.
// Check with `TZ=UTC npx jest <this file>` (and e.g. TZ=America/New_York).
describe('booking times are read in Los Angeles time', () => {
  it('timeStringToDate returns the LA instant for a booking date and time', () => {
    // 17:00 PST on Mar 1 is 01:00 UTC on Mar 2.
    expect(timeStringToDate('2026-03-01', '17:00:00').toISOString()).toBe('2026-03-02T01:00:00.000Z')
    // 17:00 PDT (after DST starts) is 00:00 UTC the next day.
    expect(timeStringToDate('2026-04-15', '17:00').toISOString()).toBe('2026-04-16T00:00:00.000Z')
  })

  it('isPastBookingStart compares against the LA start time', () => {
    const noonInLosAngeles = new Date('2026-03-01T20:00:00.000Z')

    expect(isPastBookingStart('2026-03-01', '17:00:00', noonInLosAngeles)).toBe(false)
    expect(isPastBookingStart('2026-03-01', '11:00:00', noonInLosAngeles)).toBe(true)
  })

  describe('getCancellationInfo with a booking date and start time', () => {
    beforeEach(() => {
      jest.useFakeTimers()
    })

    afterEach(() => {
      jest.useRealTimers()
    })

    it('sets the refund deadline 48 hours before the LA start time', () => {
      jest.setSystemTime(new Date('2026-04-01T00:00:00.000Z'))

      const result = getCancellationInfo('2026-04-15', '17:00:00')

      expect(result.refundDeadline.toISOString()).toBe('2026-04-14T00:00:00.000Z')
    })

    it('still refunds just before the deadline', () => {
      // 49 hours before 17:00 PDT on Apr 15.
      jest.setSystemTime(new Date('2026-04-13T23:00:00.000Z'))

      const result = getCancellationInfo('2026-04-15', '17:00:00')

      expect(result.eligibleForRefund).toBe(true)
      expect(result.hoursUntilBooking).toBe(49)
    })
  })
})
