import { readFileSync } from 'fs'
import { join } from 'path'

describe('protect bookings from renter changes migration', () => {
  it('guards inserts and updates, and lets renters change only an allowlist', () => {
    const migrationSource = readFileSync(
      join(process.cwd(), 'supabase/migrations/20261214000100_protect_bookings_from_renter_changes.sql'),
      'utf8'
    )

    expect(migrationSource).toContain('BEFORE INSERT OR UPDATE ON public.bookings')
    expect(migrationSource).toContain("current_user NOT IN ('anon', 'authenticated')")
    expect(migrationSource).toContain('Booking total does not match the venue rate')
    // Ownership must come from the stored row, or a renter could move the booking to their own venue.
    expect(migrationSource).toContain('WHERE id = OLD.venue_id AND owner_id = auth.uid()')
    expect(migrationSource).toContain(
      "ARRAY['status', 'notes', 'recurring_type', 'recurring_end_date', 'updated_at']"
    )
  })
})
