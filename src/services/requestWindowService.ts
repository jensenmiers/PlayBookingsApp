import { createAdminClient } from '@/lib/supabase/admin'
import { getDateStringInTimeZone, PLATFORM_TIME_ZONE } from '@/utils/dateHelpers'
import { minutesToTime, subtractBookingsFromRange, timeToMinutes } from '@/utils/slotSplitting'

export interface RequestWindow {
  date: string
  start_time: string
  end_time: string
}

export interface RequestSchedule {
  windows: RequestWindow[]
  /** Last date the synced schedule covers, or null when nothing is published from today on. */
  publishedThrough: string | null
}

const MIN_WINDOW_MINUTES = 60

/**
 * The synced open windows of a request-to-book venue, from today on. Pending requests keep their
 * hours open because the venue decides; confirmed bookings remove only the hours they cover.
 * The form trims windows to the notice cutoff, because time passes while the page is open.
 *
 * Bookings are not publicly readable, so this uses the admin client and returns only dates and times.
 * Returns null when the schedule cannot be loaded.
 */
export async function getRequestSchedule(venueId: string): Promise<RequestSchedule | null> {
  try {
    const supabase = createAdminClient()
    const today = getDateStringInTimeZone(new Date(), PLATFORM_TIME_ZONE)
    const [slots, bookings] = await Promise.all([
      supabase
        .from('slot_instances')
        .select('date, start_time, end_time')
        .eq('venue_id', venueId)
        .eq('is_active', true)
        .in('action_type', ['instant_book', 'request_private'])
        .gte('date', today)
        .order('date')
        .order('start_time'),
      supabase
        .from('bookings')
        .select('date, start_time, end_time')
        .eq('venue_id', venueId)
        .eq('status', 'confirmed')
        .gte('date', today)
        .order('start_time'),
    ])
    if (slots.error) throw slots.error
    if (bookings.error) throw bookings.error

    const toRange = (row: RequestWindow) => ({
      start: timeToMinutes(row.start_time),
      end: timeToMinutes(row.end_time),
    })
    const rows = slots.data as RequestWindow[]
    const booked = bookings.data as RequestWindow[]

    // Join rows that touch or overlap, so a longer request can span them.
    const merged: RequestWindow[] = []
    for (const row of rows) {
      const last = merged.at(-1)
      if (last?.date === row.date && row.start_time <= last.end_time) {
        if (row.end_time > last.end_time) last.end_time = row.end_time
      } else {
        merged.push({ ...row })
      }
    }

    return {
      windows: merged.flatMap((row) =>
        subtractBookingsFromRange(toRange(row), booked.filter(({ date }) => date === row.date).map(toRange))
          .filter(({ start, end }) => end - start >= MIN_WINDOW_MINUTES)
          .map(({ start, end }) => ({
            date: row.date,
            start_time: minutesToTime(start),
            end_time: minutesToTime(end),
          }))
      ),
      publishedThrough: rows.at(-1)?.date ?? null,
    }
  } catch (error) {
    console.error('Failed to load synced request windows:', { venueId, error })
    return null
  }
}
