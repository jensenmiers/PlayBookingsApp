import { overlapsExternalBlock } from '@/lib/externalAvailabilityBlocks'

// Slot wall times are Los Angeles times. These cases must hold whatever the host
// timezone is (production runs in UTC): check with `TZ=UTC npx jest <this file>`.
describe('overlapsExternalBlock', () => {
  const slot = { date: '2026-03-01', start_time: '17:00:00', end_time: '18:00:00' }

  it('detects a block that overlaps the slot in Los Angeles time', () => {
    expect(
      overlapsExternalBlock(slot, {
        start_at: '2026-03-01T17:15:00.000-08:00',
        end_at: '2026-03-01T18:15:00.000-08:00',
      })
    ).toBe(true)
  })

  it('ignores a block at the same wall time in UTC', () => {
    expect(
      overlapsExternalBlock(slot, {
        start_at: '2026-03-01T17:15:00.000Z',
        end_at: '2026-03-01T18:15:00.000Z',
      })
    ).toBe(false)
  })

  it('treats a block that ends exactly at slot start as not overlapping', () => {
    expect(
      overlapsExternalBlock(slot, {
        start_at: '2026-03-01T16:00:00.000-08:00',
        end_at: '2026-03-01T17:00:00.000-08:00',
      })
    ).toBe(false)
  })
})
