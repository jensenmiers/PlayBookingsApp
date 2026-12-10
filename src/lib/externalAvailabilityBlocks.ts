import { zonedDateTimeToDate } from '@/utils/dateHelpers'
import { PLATFORM_TIME_ZONE } from '@/lib/venueAdminConfig'

export interface ExternalAvailabilityBlockRow {
  id: string
  venue_id: string
  source: string
  source_event_id: string | null
  start_at: string
  end_at: string
  status: 'active' | 'cancelled'
}

/**
 * Whether a slot overlaps an external calendar block.
 * Slot wall times are read in America/Los_Angeles (matching the discovery RPC), not the host timezone.
 */
export function overlapsExternalBlock(
  slot: { date: string; start_time: string; end_time: string },
  block: Pick<ExternalAvailabilityBlockRow, 'start_at' | 'end_at'>
): boolean {
  const slotStartMs = zonedDateTimeToDate(slot.date, slot.start_time, PLATFORM_TIME_ZONE).getTime()
  const slotEndMs = zonedDateTimeToDate(slot.date, slot.end_time, PLATFORM_TIME_ZONE).getTime()
  const blockStartMs = new Date(block.start_at).getTime()
  const blockEndMs = new Date(block.end_at).getTime()

  return slotStartMs < blockEndMs && slotEndMs > blockStartMs
}
