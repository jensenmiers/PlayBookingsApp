/** @jest-environment node */

/**
 * Runs the real migration SQL in an in-memory Postgres, so search is tested on what it returns.
 */
import { readFileSync } from 'fs'
import { join } from 'path'
import { Worker } from 'worker_threads'
import { getRequestableWindows } from '@/components/venue/request-to-book/use-request-to-book-form'
import { normalizeVenueAdminConfig } from '@/lib/venueAdminConfig'
import { getRequestSchedule } from '@/services/requestWindowService'
import { minutesToTime } from '@/utils/slotSplitting'

const mockFrom = jest.fn()
jest.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({ from: mockFrom }) }))

const readMigration = (name: string) => readFileSync(join(process.cwd(), 'supabase/migrations', name), 'utf8')
/** One function from a migration, reading the test clock instead of the real one. */
const functionSql = (migration: string, start: string) => {
  const sql = readMigration(migration)
  const from = sql.indexOf(start)
  return sql.slice(from, sql.indexOf('$$;', from) + 3).replaceAll('now()', 'public.test_now()')
}
const REGULAR = 'CREATE OR REPLACE FUNCTION public.get_regular_available_slot_instances('
const before = functionSql('20260514000100_exact_minimum_advance_policy.sql', REGULAR)
const discovery = functionSql(
  '20260728005518_simplify_standard_private_pricing.sql',
  'CREATE OR REPLACE FUNCTION public.get_venues_with_next_available('
)
const after = () => functionSql('20261223000100_match_request_to_book_search_to_page.sql', REGULAR)

/** PGlite loads itself in a way Jest's sandbox blocks, so it runs in a plain Node worker. */
class Database {
  private worker = new Worker(`
    const { parentPort } = require('worker_threads')
    const { PGlite } = require('@electric-sql/pglite')
    const db = new PGlite()
    parentPort.on('message', async ({ id, method, args }) => {
      try {
        const result = await db[method](...args)
        parentPort.postMessage({ id, rows: result.rows })
      } catch (error) {
        parentPort.postMessage({ id, error: error.message })
      }
    })`, { eval: true })
  private nextId = 0

  private send(method: 'exec' | 'query', ...args: unknown[]) {
    const id = this.nextId++
    return new Promise<unknown[]>((resolve, reject) => {
      const onMessage = (reply: { id: number; rows: unknown[]; error?: string }) => {
        if (reply.id !== id) return
        this.worker.off('message', onMessage)
        if (reply.error) reject(new Error(reply.error))
        else resolve(reply.rows)
      }
      this.worker.on('message', onMessage)
      this.worker.postMessage({ id, method, args })
    })
  }

  exec = (sql: string) => this.send('exec', sql)
  query = async <T>(sql: string, params: unknown[] = []) => ({ rows: await this.send('query', sql, params) as T[] })
  close = () => this.worker.terminate()
}

const CHURCH = '00000000-0000-4000-8000-000000000001'
const INSTANT = '00000000-0000-4000-8000-000000000002'
const APPROVAL = '00000000-0000-4000-8000-000000000003'
const everyDay = (start_time: string, end_time: string) =>
  Array.from({ length: 7 }, (_, day_of_week) => ({ day_of_week, start_time, end_time }))

describe('request-to-book search windows', () => {
  let db: Database

  beforeAll(async () => {
    db = new Database()
    await db.exec(`
      CREATE SCHEMA extensions;
      CREATE TYPE slot_action_type AS ENUM ('instant_book', 'request_private', 'info_only_open_gym');
      CREATE TYPE booking_status AS ENUM ('pending', 'confirmed', 'cancelled', 'completed');
      CREATE TYPE pricing_unit AS ENUM ('hour', 'person', 'session');
      CREATE TYPE payment_method_type AS ENUM ('on_site', 'in_app');
      CREATE TABLE test_clock (at TIMESTAMPTZ);
      CREATE FUNCTION test_now() RETURNS TIMESTAMPTZ LANGUAGE sql STABLE AS 'SELECT at FROM public.test_clock';
      -- Stand-ins for the PostGIS pieces discovery uses for distance.
      CREATE DOMAIN geography AS TEXT;
      CREATE FUNCTION st_makepoint(float8, float8) RETURNS TEXT LANGUAGE sql AS 'SELECT ''''';
      CREATE FUNCTION st_setsrid(TEXT, INT) RETURNS TEXT LANGUAGE sql AS 'SELECT $1';
      CREATE FUNCTION st_distance(geography, geography) RETURNS float8 LANGUAGE sql AS 'SELECT 0::float8';
      CREATE FUNCTION st_dwithin(geography, geography, float8) RETURNS BOOLEAN LANGUAGE sql AS 'SELECT true';
      CREATE TABLE venues (
        id UUID PRIMARY KEY, name TEXT, city TEXT, state TEXT, address TEXT, hourly_rate NUMERIC DEFAULT 100,
        instant_booking BOOLEAN DEFAULT false, booking_mode TEXT NOT NULL, insurance_required BOOLEAN DEFAULT false,
        offers_open_gym BOOLEAN DEFAULT false, offers_private_rental BOOLEAN DEFAULT true, drop_in_price NUMERIC,
        latitude NUMERIC, longitude NUMERIC, location geography DEFAULT 'here', is_active BOOLEAN DEFAULT true);
      CREATE TABLE venue_admin_configs (
        venue_id UUID UNIQUE, drop_in_enabled BOOLEAN DEFAULT false, drop_in_price NUMERIC,
        min_advance_booking_days INT NOT NULL DEFAULT 0, min_advance_lead_time_hours INT NOT NULL DEFAULT 0,
        operating_hours JSONB NOT NULL DEFAULT '[]', blackout_dates DATE[] NOT NULL DEFAULT '{}',
        holiday_dates DATE[] NOT NULL DEFAULT '{}');
      CREATE TABLE slot_instances (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(), venue_id UUID, date DATE, start_time TIME, end_time TIME,
        action_type slot_action_type DEFAULT 'request_private', blocks_inventory BOOLEAN DEFAULT false,
        is_active BOOLEAN DEFAULT true);
      CREATE TABLE slot_instance_pricing (
        slot_instance_id UUID, amount_cents INT, currency TEXT, unit pricing_unit, payment_method payment_method_type);
      CREATE TABLE bookings (venue_id UUID, date DATE, start_time TIME, end_time TIME, status booking_status);
      CREATE TABLE recurring_bookings (LIKE bookings);
      CREATE TABLE external_availability_blocks (
        venue_id UUID, start_at TIMESTAMPTZ, end_at TIMESTAMPTZ, status TEXT DEFAULT 'active');
      INSERT INTO venues (id, name, booking_mode) VALUES
        ('${CHURCH}', 'Church', 'request_to_book'),
        ('${INSTANT}', 'Instant', 'instant_slots'),
        ('${APPROVAL}', 'Approval', 'approval_slots');
    `)
  }, 60_000)

  afterAll(() => db.close())

  beforeEach(async () => {
    await db.exec(`
      TRUNCATE test_clock, venue_admin_configs, slot_instances, bookings, recurring_bookings, external_availability_blocks;
      INSERT INTO test_clock VALUES ('2026-12-23 14:10-08');
      INSERT INTO venue_admin_configs (venue_id, min_advance_booking_days, operating_hours)
        SELECT id, 1, '${JSON.stringify(everyDay('07:00:00', '22:00:00'))}' FROM venues;
    `)
    await db.exec(after())
  })

  const slot = (venue: string, date: string, start: string, end: string, action = 'request_private') =>
    db.query('INSERT INTO slot_instances (venue_id, date, start_time, end_time, action_type) VALUES ($1, $2, $3, $4, $5)',
      [venue, date, start, end, action])
  const book = (venue: string, date: string, start: string, end: string, status: string, table = 'bookings') =>
    db.query(`INSERT INTO ${table} VALUES ($1, $2, $3, $4, $5)`, [venue, date, start, end, status])
  const search = async (venue: string | null, from: string | null = null, to: string | null = null, on: string | null = null) => {
    const { rows } = await db.query<{ slot: string }>(`
      SELECT slot_date::text || ' ' || to_char(start_time, 'HH24:MI') || '-' || to_char(end_time, 'HH24:MI') AS slot
      FROM get_regular_available_slot_instances($1, $2, $3, $4)`, [venue, from, to, on])
    return rows.map((row) => row.slot)
  }
  const nextFor = async (name: string, on: string | null = null) => {
    const { rows } = await db.query<{ slot: string | null }>(`
      SELECT next_slot_date::text || ' ' || to_char(next_slot_start_time, 'HH24:MI') AS slot
      FROM get_venues_with_next_available('all', $1) WHERE venue_name = $2`, [on, name])
    return rows[0].slot
  }

  describe('request-to-book venues', () => {
    it('keeps a window with a pending request, and removes only the hours of a confirmed booking', async () => {
      await slot(CHURCH, '2026-12-29', '08:00', '18:00')
      await book(CHURCH, '2026-12-29', '17:00', '19:00', 'pending')
      expect(await search(CHURCH)).toEqual(['2026-12-29 08:00-18:00'])

      await book(CHURCH, '2026-12-29', '10:00', '12:00', 'confirmed')
      expect(await search(CHURCH)).toEqual(['2026-12-29 08:00-10:00', '2026-12-29 12:00-18:00'])
    })

    it('trims a window that opens inside the notice period instead of hiding it', async () => {
      await slot(CHURCH, '2026-12-24', '08:00', '18:00')
      // 24 hours notice plus the form's 30 minutes is 2:40 PM, so the next half hour is 3 PM.
      expect(await search(CHURCH)).toEqual(['2026-12-24 15:00-18:00'])

      await db.exec("UPDATE test_clock SET at = '2026-12-23 16:45-08'")
      expect(await search(CHURCH)).toEqual([])
    })

    it('ignores external calendar blocks and recurring bookings, like the page', async () => {
      await slot(CHURCH, '2026-12-29', '08:00', '18:00')
      await book(CHURCH, '2026-12-29', '09:00', '10:00', 'confirmed', 'recurring_bookings')
      await db.exec(`INSERT INTO external_availability_blocks VALUES
        ('${CHURCH}', '2026-12-29 13:00-08', '2026-12-29 15:00-08')`)

      expect(await search(CHURCH)).toEqual(['2026-12-29 08:00-18:00'])
    })

    it('does not break search for other venues when its data is bad', async () => {
      await slot(CHURCH, '2026-12-29', '08:00', '18:00')
      await slot(INSTANT, '2026-12-29', '08:00', '09:00', 'instant_book')
      await book(CHURCH, '2026-12-29', '17:00', '10:00', 'confirmed')
      expect(await search(INSTANT)).toEqual(['2026-12-29 08:00-09:00'])
      expect(await search(null)).toEqual(['2026-12-29 08:00-18:00', '2026-12-29 08:00-09:00'])

      await db.exec(`UPDATE venue_admin_configs SET min_advance_booking_days = 20261224 WHERE venue_id = '${CHURCH}'`)
      expect(await search(null)).toEqual(['2026-12-29 08:00-09:00'])
    })

    it('honours each way of choosing dates', async () => {
      for (const date of ['2026-12-28', '2026-12-29', '2026-12-30']) await slot(CHURCH, date, '08:00', '18:00')
      const days = async (...args: Array<string | null>) =>
        (await search(CHURCH, ...args)).map((window) => window.slice(8, 10))

      expect(await days()).toEqual(['28', '29', '30'])
      expect(await days('2026-12-29')).toEqual(['29', '30'])
      expect(await days(null, '2026-12-29')).toEqual(['28', '29'])
      expect(await days('2026-12-29', '2026-12-29')).toEqual(['29'])
      expect(await days('2026-12-28', '2026-12-28', '2026-12-30')).toEqual(['30'])
    })

    it('returns the id of the synced slot each window came from', async () => {
      await slot(CHURCH, '2026-12-29', '08:00', '10:00')
      await slot(CHURCH, '2026-12-29', '12:00', '18:00')
      const { rows } = await db.query(`
        SELECT count(*)::int AS matched FROM get_regular_available_slot_instances() w
        JOIN slot_instances s ON s.id = w.slot_id AND s.start_time = w.start_time`)

      expect(rows).toEqual([{ matched: 2 }])
    })
  })

  describe.each([
    ['instant', INSTANT, 'instant_book', 'Instant'],
    ['approval', APPROVAL, 'request_private', 'Approval'],
  ])('%s venues', (_, venue, action, name) => {
    it('still hides a slot held by a pending request', async () => {
      await slot(venue, '2026-12-29', '17:00', '18:00', action)
      await slot(venue, '2026-12-29', '19:00', '20:00', action)
      await book(venue, '2026-12-29', '17:00', '18:00', 'pending')

      expect(await search(venue)).toEqual(['2026-12-29 19:00-20:00'])
      await db.exec(discovery)
      expect(await nextFor(name)).toBe('2026-12-29 19:00')
    })

    it('returns exactly the same rows as before the change', async () => {
      for (const date of ['2026-12-24', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']) {
        for (const hour of [8, 13, 14, 15, 17, 19]) await slot(venue, date, `${hour}:00`, `${hour + 1}:00`, action)
      }
      await slot(CHURCH, '2026-12-29', '08:00', '18:00')
      await slot(venue, '2026-12-30', '19:00', '21:00', 'info_only_open_gym')
      await db.exec(`UPDATE slot_instances SET blocks_inventory = true WHERE action_type = 'info_only_open_gym';
        UPDATE slot_instances SET is_active = false WHERE date = '2026-12-30' AND start_time = '08:00';
        UPDATE venue_admin_configs SET drop_in_enabled = true, blackout_dates = '{2026-12-31}';
        INSERT INTO external_availability_blocks VALUES ('${venue}', '2026-12-28 13:30-08', '2026-12-28 14:30-08')`)
      await book(venue, '2026-12-29', '08:00', '09:00', 'pending')
      await book(venue, '2026-12-29', '13:00', '14:00', 'confirmed')
      await book(venue, '2026-12-29', '15:00', '16:00', 'cancelled')
      await book(venue, '2026-12-30', '17:00', '18:00', 'confirmed', 'recurring_bookings')

      const rows = () => db.query(`SELECT * FROM get_regular_available_slot_instances() WHERE venue_id = '${venue}'`)
        .then((result) => result.rows)
      const now = await rows()
      await db.exec(before)
      const then = await rows()

      expect(then.length).toBeGreaterThan(5)
      expect(now).toEqual(then)
    })
  })

  it('picks each venue its own next opening in discovery', async () => {
    await db.exec(discovery)
    await slot(CHURCH, '2026-12-29', '08:00', '18:00')
    await slot(CHURCH, '2026-12-30', '08:00', '20:00')
    await slot(INSTANT, '2026-12-29', '08:00', '09:00', 'instant_book')
    await slot(INSTANT, '2026-12-30', '08:00', '09:00', 'instant_book')
    for (const venue of [CHURCH, INSTANT]) await book(venue, '2026-12-29', '08:00', '09:00', 'pending')

    expect(await nextFor('Church')).toBe('2026-12-29 08:00')
    expect(await nextFor('Instant')).toBe('2026-12-30 08:00')
    expect(await nextFor('Church', '2026-12-30')).toBe('2026-12-30 08:00')
  })

  describe('matches the venue page', () => {
    /** The windows the page lists, from its own service and form code, on the same rows. */
    const pageWindows = async () => {
      mockFrom.mockImplementation((table: string) => {
        const filters: string[] = []
        const query = {
          select: () => query,
          eq: (column: string, value: unknown) => { filters.push(`${column} = '${value}'`); return query },
          gte: (column: string, value: string) => { filters.push(`${column} >= '${value}'`); return query },
          in: (column: string, values: string[]) => { filters.push(`${column} IN ('${values.join("','")}')`); return query },
          order: () => query,
          then: (resolve: (value: unknown) => void, reject: (error: unknown) => void) => db.query(`
            SELECT date::text, start_time::text, end_time::text FROM ${table}
            WHERE ${filters.join(' AND ')} ORDER BY date, start_time`)
            .then(({ rows }) => resolve({ data: rows, error: null }), reject),
        }
        return query
      })
      const { rows: [clock] } = await db.query<{ ms: string }>('SELECT extract(epoch FROM at) * 1000 AS ms FROM test_clock')
      const { rows: [config] } = await db.query<Record<string, unknown>>(`
        SELECT min_advance_booking_days, min_advance_lead_time_hours, operating_hours,
          blackout_dates::text[], holiday_dates::text[] FROM venue_admin_configs WHERE venue_id = '${CHURCH}'`)
      // Freeze only the date: the database worker still needs real timers.
      jest.useFakeTimers({
        now: Number(clock.ms),
        doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate',
          'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'],
      })
      try {
        const schedule = await getRequestSchedule(CHURCH)
        return getRequestableWindows({ config: normalizeVenueAdminConfig(CHURCH, config), schedule })
          .map(({ date, open, close }) => `${date} ${minutesToTime(open).slice(0, 5)}-${minutesToTime(close).slice(0, 5)}`)
      } finally {
        jest.useRealTimers()
      }
    }

    it.each([
      ['a plain window', ''],
      ['a window opening inside the notice period', "UPDATE test_clock SET at = '2026-12-28 14:10-08'"],
      ['a cutoff exactly on the half hour', "UPDATE test_clock SET at = '2026-12-28 14:30-08'"],
      ['an opening off the half hour that already leaves enough notice', "UPDATE test_clock SET at = '2026-12-30 07:40-08'"],
      ['a confirmed booking ending off the half hour', `INSERT INTO bookings VALUES
        ('${CHURCH}', '2026-12-29', '08:00', '10:45', 'confirmed'); UPDATE test_clock SET at = '2026-12-28 10:10-08'`],
      ['a slot ending on the last second of the day', `INSERT INTO slot_instances (venue_id, date, start_time, end_time) VALUES
        ('${CHURCH}', '2027-01-04', '08:00', '23:59:59'); UPDATE venue_admin_configs SET operating_hours =
        '${JSON.stringify(everyDay('07:00', '25:00'))}'`],
      ['the last bookable hour', "UPDATE test_clock SET at = '2026-12-28 16:30-08'"],
      ['just past the last bookable hour', "UPDATE test_clock SET at = '2026-12-28 16:31-08'"],
      ['no notice period', "UPDATE venue_admin_configs SET min_advance_booking_days = 0; UPDATE test_clock SET at = '2026-12-29 11:20-08'"],
      ['notice in days and hours', 'UPDATE venue_admin_configs SET min_advance_lead_time_hours = 125'],
      ['pending and confirmed bookings', `INSERT INTO bookings VALUES
        ('${CHURCH}', '2026-12-29', '08:00', '09:00', 'pending'),
        ('${CHURCH}', '2026-12-29', '10:00', '12:00', 'confirmed'),
        ('${CHURCH}', '2026-12-29', '12:30', '15:00', 'confirmed'),
        ('${CHURCH}', '2026-12-30', '08:00', '20:00', 'cancelled')`],
      ['a leftover shorter than an hour', `INSERT INTO bookings VALUES
        ('${CHURCH}', '2026-12-29', '08:30', '17:15', 'confirmed')`],
      ['windows that touch, overlap and leave a gap', `INSERT INTO slot_instances (venue_id, date, start_time, end_time) VALUES
        ('${CHURCH}', '2027-01-04', '08:00', '12:00'), ('${CHURCH}', '2027-01-04', '12:00', '14:00'),
        ('${CHURCH}', '2027-01-04', '13:00', '15:00'), ('${CHURCH}', '2027-01-04', '16:00', '18:00')`],
      ['split and shorter operating hours', `UPDATE venue_admin_configs SET operating_hours =
        '${JSON.stringify([...everyDay('09:00', '12:00'), ...everyDay('13:00', '17:30')])}'`],
      ['operating hours mistyped past midnight', `UPDATE venue_admin_configs SET operating_hours =
        '${JSON.stringify(everyDay('09:00', '25:00'))}'`],
      ['a weekday the venue is closed', `UPDATE venue_admin_configs SET operating_hours =
        '${JSON.stringify(everyDay('07:00', '22:00').filter((day) => day.day_of_week !== 2))}'`],
      ['no operating hours set', `UPDATE venue_admin_configs SET operating_hours = '[]';
        INSERT INTO slot_instances (venue_id, date, start_time, end_time) VALUES ('${CHURCH}', '2027-01-04', '05:00', '23:30')`],
      ['blackout and holiday dates', "UPDATE venue_admin_configs SET blackout_dates = '{2026-12-29}', holiday_dates = '{2026-12-31}'"],
      ['inactive and open-gym slots', "UPDATE slot_instances SET is_active = false WHERE date = '2026-12-29'; UPDATE slot_instances SET action_type = 'info_only_open_gym' WHERE date = '2026-12-31'"],
      ['notice that spans the change to daylight time', `UPDATE test_clock SET at = '2027-03-13 10:00-08';
        INSERT INTO slot_instances (venue_id, date, start_time, end_time) VALUES ('${CHURCH}', '2027-03-14', '08:00', '18:00')`],
      ['notice that spans the change to standard time', `UPDATE test_clock SET at = '2026-10-31 10:00-07';
        INSERT INTO slot_instances (venue_id, date, start_time, end_time) VALUES ('${CHURCH}', '2026-11-01', '08:00', '18:00')`],
    ])('with %s', async (_, change) => {
      await slot(CHURCH, '2026-12-23', '08:30', '18:00')
      await slot(CHURCH, '2026-12-29', '08:00', '18:00')
      await slot(CHURCH, '2026-12-30', '08:00', '20:00')
      await slot(CHURCH, '2026-12-31', '08:15', '18:45')
      if (change) await db.exec(change)

      const page = await pageWindows()
      expect(page.length).toBeGreaterThan(0)
      expect(await search(CHURCH)).toEqual(page)
    })
  })
})
