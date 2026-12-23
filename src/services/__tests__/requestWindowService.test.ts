import { getRequestSchedule } from '../requestWindowService'

const mockFrom = jest.fn()

jest.mock('@/lib/supabase/admin', () => ({
  createAdminClient: () => ({ from: mockFrom }),
}))

type Row = Record<string, string | boolean>

/** Applies the filters the service sends, so a missing filter changes the result. */
function table(rows: Row[], error: { message: string } | null = null) {
  let result = rows
  const orderBy: string[] = []
  const query = {
    select: () => query,
    eq: (column: string, value: string | boolean) => {
      result = result.filter((row) => row[column] === value)
      return query
    },
    gte: (column: string, value: string) => {
      result = result.filter((row) => row[column] >= value)
      return query
    },
    in: (column: string, values: string[]) => {
      result = result.filter((row) => values.includes(row[column] as string))
      return query
    },
    // Like the database, the first column ordered by comes first.
    order: (column: string) => {
      orderBy.push(column)
      return query
    },
    then: (resolve: (value: unknown) => void) => {
      const key = (row: Row) => orderBy.map((column) => row[column]).join(' ')
      const data = [...result].sort((a, b) => key(a).localeCompare(key(b)))
      resolve({ data: error ? null : data, error })
    },
  }
  return query
}

const slot = (date: string, start_time: string, end_time: string, overrides: Row = {}): Row => ({
  venue_id: 'church', date, start_time, end_time, is_active: true, action_type: 'request_private', ...overrides,
})
const booking = (date: string, start_time: string, end_time: string, status: string, overrides: Row = {}): Row => ({
  venue_id: 'church', date, start_time, end_time, status, ...overrides,
})
const load = (slots: Row[], bookings: Row[] = []) => {
  mockFrom.mockImplementation((name: string) => table(name === 'slot_instances' ? slots : bookings))
  return getRequestSchedule('church')
}

describe('getRequestSchedule', () => {
  beforeEach(() => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-12-24T05:00:00.000Z')) // Dec 23, 9 PM in Los Angeles; already Dec 24 in UTC
  })

  afterEach(() => jest.useRealTimers())

  it('returns only the dates and times of active windows from today in Los Angeles on', async () => {
    const schedule = await load([
      slot('2026-12-30', '08:00:00', '20:00:00'),
      slot('2026-12-22', '08:00:00', '18:00:00'),
      slot('2026-12-23', '08:30:00', '18:00:00'),
      slot('2026-12-29', '08:00:00', '18:00:00'),
      slot('2026-12-28', '08:00:00', '18:00:00', { is_active: false }),
      slot('2026-12-31', '08:00:00', '18:00:00', { action_type: 'info_only_open_gym' }),
      slot('2026-12-31', '08:00:00', '18:00:00', { venue_id: 'other' }),
    ])

    expect(schedule).toEqual({
      windows: [
        { date: '2026-12-23', start_time: '08:30:00', end_time: '18:00:00' },
        { date: '2026-12-29', start_time: '08:00:00', end_time: '18:00:00' },
        { date: '2026-12-30', start_time: '08:00:00', end_time: '20:00:00' },
      ],
      publishedThrough: '2026-12-30',
    })
  })

  it('keeps a window that has a pending request', async () => {
    const schedule = await load(
      [slot('2026-12-29', '08:00:00', '18:00:00')],
      [booking('2026-12-29', '17:00:00', '19:00:00', 'pending')]
    )

    expect(schedule?.windows).toEqual([{ date: '2026-12-29', start_time: '08:00:00', end_time: '18:00:00' }])
  })

  it('removes only the hours a confirmed booking covers', async () => {
    const schedule = await load(
      [slot('2026-12-29', '08:00:00', '18:00:00'), slot('2026-12-30', '08:00:00', '20:00:00')],
      [
        booking('2026-12-29', '15:00:00', '16:00:00', 'confirmed'),
        booking('2026-12-29', '10:00:00', '12:00:00', 'confirmed'),
        booking('2026-12-30', '08:00:00', '20:00:00', 'confirmed', { venue_id: 'other' }),
      ]
    )

    expect(schedule?.windows).toEqual([
      { date: '2026-12-29', start_time: '08:00:00', end_time: '10:00:00' },
      { date: '2026-12-29', start_time: '12:00:00', end_time: '15:00:00' },
      { date: '2026-12-29', start_time: '16:00:00', end_time: '18:00:00' },
      { date: '2026-12-30', start_time: '08:00:00', end_time: '20:00:00' },
    ])
  })

  it('joins windows that touch or overlap, so a longer request fits across them', async () => {
    const schedule = await load([
      slot('2026-12-29', '08:00:00', '12:00:00'),
      slot('2026-12-29', '09:00:00', '10:00:00'),
      slot('2026-12-29', '12:00:00', '15:00:00'),
      slot('2026-12-29', '16:00:00', '18:00:00'),
      slot('2026-12-30', '18:00:00', '20:00:00'),
    ])

    expect(schedule?.windows).toEqual([
      { date: '2026-12-29', start_time: '08:00:00', end_time: '15:00:00' },
      { date: '2026-12-29', start_time: '16:00:00', end_time: '18:00:00' },
      { date: '2026-12-30', start_time: '18:00:00', end_time: '20:00:00' },
    ])
  })

  it('drops leftovers shorter than an hour, and still counts a fully booked day as published', async () => {
    const schedule = await load(
      [slot('2026-12-29', '08:00:00', '18:00:00')],
      [booking('2026-12-29', '08:30:00', '18:00:00', 'confirmed')]
    )

    expect(schedule).toEqual({ windows: [], publishedThrough: '2026-12-29' })
  })

  it('says nothing is published when there are no windows', async () => {
    expect(await load([])).toEqual({ windows: [], publishedThrough: null })
  })

  it('returns null when bookings cannot be read, so a booked hour is never shown as open', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})
    mockFrom.mockImplementation((name: string) => name === 'slot_instances'
      ? table([slot('2026-12-29', '08:00:00', '18:00:00')])
      : table([], { message: 'permission denied' }))

    expect(await getRequestSchedule('church')).toBeNull()
    expect(consoleError).toHaveBeenCalled()
    consoleError.mockRestore()
  })
})
