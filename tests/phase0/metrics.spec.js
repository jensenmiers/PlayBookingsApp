import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { test, expect } from '@playwright/test'
import { venue } from './fixture'

test('weekly operator SQL scores the request week and keeps venue cancellations separate', async () => {
  const doc = readFileSync('docs/operations/request-metrics.md', 'utf8')
  // Freeze the clock on the Monday after LA switches to daylight time.
  const sql = doc.split('```sql')[1].split('```')[0].replaceAll('now()', "timestamptz '2026-03-09 10:00Z'")
  const db = new PGlite()
  try {
    await db.exec(`
      create table users(id int, email text);
      create table bookings(id int, renter_id int, venue_id uuid default '${venue.id}',
        status text, created_at timestamptz);
      create table audit_logs(record_id int, table_name text default 'bookings',
        created_at timestamptz, new_values jsonb);
      insert into users values (1, 'crew@example.invalid'), (2, 'JensenMiers@GMAIL.COM');
      insert into bookings(id, renter_id, status, created_at) values
        (1, 1, 'cancelled', '2026-03-09 06:59Z'),
        (2, 1, 'cancelled', '2026-03-08 09:45Z'),
        (3, 1, 'cancelled', '2026-03-05 12:00Z'),
        (4, 1, 'cancelled', '2026-03-04 12:00Z'),
        (5, 1, 'pending',   '2026-03-03 12:00Z'),
        (6, 1, 'cancelled', '2026-03-02 08:00Z'),
        (7, 2, 'confirmed', '2026-03-03 12:00Z'),
        (8, 1, 'pending',   '2026-03-09 07:00Z'),
        (10, 1, 'confirmed', '2026-03-03 12:00Z'),
        (11, 1, 'cancelled', '2026-03-03 12:00Z');
      insert into bookings values (9, 1, gen_random_uuid(), 'pending', '2026-03-03 12:00Z');
      insert into audit_logs(record_id, created_at, new_values) values
        (1, '2026-03-09 08:00Z', '{"request_decision":"confirmed","answer_minutes":10}'),
        (1, '2026-03-09 09:00Z', '{"request_decision":"cancelled_by_venue"}'),
        (2, '2026-03-08 10:15Z', '{"request_decision":"declined"}'),
        (3, '2026-03-05 13:00Z', '{"request_decision":"declined","decline_category":"time_unavailable","answer_minutes":50}'),
        (4, '2026-03-04 14:00Z', '{"request_decision":"declined","decline_category":"other","answer_minutes":100}'),
        (11, '2026-03-03 13:00Z', '{"request_decision":"cancelled_by_venue"}'),
        (7, '2026-03-03 12:01Z', '{"request_decision":"confirmed","answer_minutes":1}');
    `)
    const { rows } = await db.query(sql)
    expect(rows).toHaveLength(8)
    expect(rows[0]).toMatchObject({ real_requests: 1, still_waiting: 1, median_answer_minutes: null, accuracy_pct: null })
    expect(rows[1]).toMatchObject({
      real_requests: 8, confirmed: 1, declined_time: 2, declined_other: 1,
      still_waiting: 1, cancelled_by_venue: 2,
      unclassified_cancellations: 1, unmatched_confirmations: 2,
      median_answer_minutes: '40', accuracy_pct: '33',
    })
    expect(rows[1]).not.toHaveProperty('withdrawn_by_renter')
    for (const row of rows.slice(2)) {
      expect(row).toMatchObject({ real_requests: 0, median_answer_minutes: null, accuracy_pct: null })
    }
  } finally {
    await db.close()
  }
})
