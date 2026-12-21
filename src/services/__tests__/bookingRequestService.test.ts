import { createAdminClient } from '@/lib/supabase/admin'
import { PaymentService } from '../paymentService'
import { BookingRequestService } from '../bookingRequestService'

jest.mock('@/lib/stripe', () => ({ stripe: {} }))
jest.mock('@/lib/supabase/admin', () => ({ createAdminClient: jest.fn() }))
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }))

type Row = Record<string, unknown>

/** Applies the filters for real, so the overlap rules are tested and not just the calls. */
function makeBookingsQuery(booking: Row | null, otherBookings: Row[]) {
  let rows = otherBookings
  const keep = (test: (row: Row) => boolean) => {
    rows = rows.filter(test)
    return query
  }
  const query = {
    eq: (column: string, value: unknown) => keep((row) => row[column] === value),
    lt: (column: string, value: string) => keep((row) => String(row[column]) < value),
    gt: (column: string, value: string) => keep((row) => String(row[column]) > value),
    limit: async (count: number) => ({ data: rows.slice(0, count), error: null }),
    maybeSingle: async () => ({ data: booking, error: null }),
  }
  return query
}

function makeAdminClient({
  booking,
  venue = { booking_mode: 'request_to_book', instant_booking: false },
  updatedBooking,
  auditError = null,
  otherBookings = [],
  payments = [],
  paymentError = null,
}: {
  booking: Row | null
  venue?: Row | null
  updatedBooking?: Row | null
  auditError?: { message: string } | null
  otherBookings?: Row[]
  payments?: Row[]
  paymentError?: { message: string } | null
}) {
  const bookingUpdate = jest.fn()
  const updateEqStatus = jest.fn()
  const auditInsert = jest.fn().mockResolvedValue({ error: auditError })

  const from = jest.fn().mockImplementation((table: string) => {
    if (table === 'bookings') {
      return {
        select: jest.fn().mockImplementation(() => makeBookingsQuery(booking, otherBookings)),
        update: bookingUpdate.mockReturnValue({
          eq: jest.fn().mockReturnValue({
            eq: updateEqStatus.mockReturnValue({
              select: jest.fn().mockReturnValue({
                maybeSingle: jest.fn().mockResolvedValue({
                  data: updatedBooking === undefined ? booking : updatedBooking,
                  error: null,
                }),
              }),
            }),
          }),
        }),
      }
    }
    if (table === 'payments') {
      return {
        select: () => ({
          eq: async (column: string, value: string) => ({
            data: payments.filter(row => row[column] === value),
            error: paymentError,
          }),
        }),
      }
    }
    if (table === 'venues') {
      return {
        select: jest.fn().mockReturnValue({
          eq: jest.fn().mockReturnValue({
            maybeSingle: jest.fn().mockResolvedValue({ data: venue, error: null }),
          }),
        }),
      }
    }
    if (table === 'audit_logs') {
      return { insert: auditInsert }
    }
    throw new Error(`Unexpected table ${table}`)
  })

  return { client: { from }, bookingUpdate, updateEqStatus, auditInsert }
}

const pendingBooking = {
  id: 'booking-1',
  venue_id: 'venue-1',
  renter_id: 'renter-1',
  date: '2026-11-28',
  start_time: '10:00:00',
  end_time: '12:00:00',
  status: 'pending',
  created_at: '2026-11-25T17:00:00+00:00',
}

function setup(clientOptions: Parameters<typeof makeAdminClient>[0]) {
  const admin = makeAdminClient(clientOptions)
  const confirmationEmail = { sendIfNeeded: jest.fn().mockResolvedValue({ status: 'sent', emailId: 'e1' }) }
  const requestEmail = { sendDeclined: jest.fn().mockResolvedValue(undefined) }
  const service = new BookingRequestService({
    adminClient: () => admin.client as never,
    confirmationEmail,
    requestEmail,
  })
  return { service, admin, confirmationEmail, requestEmail }
}

describe('BookingRequestService', () => {
  it('confirms a pending request, logs it, and emails the renter', async () => {
    const { service, admin, confirmationEmail } = setup({
      booking: pendingBooking,
      updatedBooking: { ...pendingBooking, status: 'confirmed' },
    })

    const result = await service.confirm({ venueId: 'venue-1', bookingId: 'booking-1', adminUserId: 'admin-1' })

    expect(admin.bookingUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'confirmed' }))
    expect(admin.updateEqStatus).toHaveBeenCalledWith('status', 'pending')
    expect(admin.auditInsert).toHaveBeenCalledWith(expect.objectContaining({
      table_name: 'bookings',
      record_id: 'booking-1',
      action: 'update',
      new_values: expect.objectContaining({ request_decision: 'confirmed' }),
      user_id: 'admin-1',
    }))
    expect(confirmationEmail.sendIfNeeded).toHaveBeenCalledWith('booking-1')
    expect(result).toEqual({
      booking: expect.objectContaining({ status: 'confirmed' }),
      previousStatus: 'pending',
      emailSent: true,
      answerMinutes: expect.any(Number),
    })
  })

  it('declines a pending request as cancelled, keeps the reason in the log, and emails it', async () => {
    const { service, admin, requestEmail } = setup({
      booking: pendingBooking,
      updatedBooking: { ...pendingBooking, status: 'cancelled' },
    })

    const result = await service.decline({
      venueId: 'venue-1',
      bookingId: 'booking-1',
      adminUserId: 'admin-1',
      reason: 'Church event that morning',
    })

    expect(admin.bookingUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }))
    expect(admin.auditInsert).toHaveBeenCalledWith(expect.objectContaining({
      action: 'update',
      new_values: expect.objectContaining({
        request_decision: 'declined',
        decline_reason: 'Church event that morning',
      }),
    }))
    expect(requestEmail.sendDeclined).toHaveBeenCalledWith('booking-1', 'Church event that morning', { wasConfirmed: false })
    expect(result.emailSent).toBe(true)
  })

  describe('request metrics', () => {
    const decision = { venueId: 'venue-1', bookingId: 'booking-1', adminUserId: 'admin-1' }

    beforeEach(() => {
      jest.useFakeTimers({ now: new Date('2026-11-25T18:35:20Z') })
    })
    afterEach(() => {
      jest.useRealTimers()
    })

    it('records the whole minutes from request to confirm', async () => {
      const { service, admin } = setup({
        booking: pendingBooking,
        updatedBooking: { ...pendingBooking, status: 'confirmed' },
      })

      const result = await service.confirm(decision)

      expect(result.answerMinutes).toBe(95)
      expect(admin.auditInsert.mock.calls[0][0].new_values).toMatchObject({ answer_minutes: 95 })
    })

    it('records the answer time and the internal category on a decline, without emailing the category', async () => {
      const { service, admin, requestEmail } = setup({
        booking: pendingBooking,
        updatedBooking: { ...pendingBooking, status: 'cancelled' },
      })

      const result = await service.decline({ ...decision, category: 'time_unavailable' })

      expect(result.answerMinutes).toBe(95)
      expect(admin.auditInsert.mock.calls[0][0].new_values).toMatchObject({
        request_decision: 'declined',
        answer_minutes: 95,
        decline_category: 'time_unavailable',
      })
      expect(requestEmail.sendDeclined).toHaveBeenCalledWith('booking-1', null, { wasConfirmed: false })
    })

    it('records neither when the venue cancels a confirmed booking, which is not an answer', async () => {
      const confirmed = { ...pendingBooking, status: 'confirmed' }
      const { service, admin } = setup({
        booking: confirmed,
        updatedBooking: { ...confirmed, status: 'cancelled' },
      })

      const result = await service.decline({ ...decision, cancelConfirmed: true, category: 'other' })

      expect(result.answerMinutes).toBeNull()
      const logged = admin.auditInsert.mock.calls[0][0].new_values
      expect(logged.request_decision).toBe('cancelled_by_venue')
      expect(logged).not.toHaveProperty('answer_minutes')
      expect(logged).not.toHaveProperty('decline_category')
    })
  })

  it('keeps the decision when the email fails and reports it', async () => {
    const { service, confirmationEmail } = setup({
      booking: pendingBooking,
      updatedBooking: { ...pendingBooking, status: 'confirmed' },
    })
    confirmationEmail.sendIfNeeded.mockRejectedValue(new Error('Resend down'))
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})

    const result = await service.confirm({ venueId: 'venue-1', bookingId: 'booking-1', adminUserId: 'admin-1' })

    expect(result.emailSent).toBe(false)
    expect(result.booking.status).toBe('confirmed')
    consoleError.mockRestore()
  })

  it('still emails the renter when the audit log write fails', async () => {
    const { service, confirmationEmail } = setup({
      booking: pendingBooking,
      updatedBooking: { ...pendingBooking, status: 'confirmed' },
      auditError: { message: 'violates check constraint' },
    })
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})

    const result = await service.confirm({ venueId: 'venue-1', bookingId: 'booking-1', adminUserId: 'admin-1' })

    expect(confirmationEmail.sendIfNeeded).toHaveBeenCalledWith('booking-1')
    expect(result.emailSent).toBe(true)
    expect(consoleError).toHaveBeenCalled()
    consoleError.mockRestore()
  })

  it('refuses to confirm a booking that is not pending', async () => {
    const { service, admin } = setup({ booking: { ...pendingBooking, status: 'confirmed' } })

    await expect(
      service.confirm({ venueId: 'venue-1', bookingId: 'booking-1', adminUserId: 'admin-1' })
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(admin.bookingUpdate).not.toHaveBeenCalled()
  })

  it('refuses a booking from another venue', async () => {
    const { service } = setup({ booking: { ...pendingBooking, venue_id: 'venue-2' } })

    await expect(
      service.confirm({ venueId: 'venue-1', bookingId: 'booking-1', adminUserId: 'admin-1' })
    ).rejects.toMatchObject({ statusCode: 400 })
  })

  it('refuses bookings at venues that take payment, so the payment flow is never skipped', async () => {
    const { service, admin } = setup({
      booking: pendingBooking,
      venue: { booking_mode: 'instant_slots', instant_booking: true },
    })

    await expect(
      service.confirm({ venueId: 'venue-1', bookingId: 'booking-1', adminUserId: 'admin-1' })
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(admin.bookingUpdate).not.toHaveBeenCalled()
  })

  it('reports a conflict when the request was answered in the meantime', async () => {
    const { service, admin } = setup({ booking: pendingBooking, updatedBooking: null })

    await expect(
      service.confirm({ venueId: 'venue-1', bookingId: 'booking-1', adminUserId: 'admin-1' })
    ).rejects.toMatchObject({ statusCode: 409 })
    expect(admin.auditInsert).not.toHaveBeenCalled()
  })

  it('refuses to confirm a request that overlaps a confirmed booking, naming the clash', async () => {
    const { service, admin, confirmationEmail } = setup({
      booking: pendingBooking,
      otherBookings: [
        { ...pendingBooking, id: 'booking-2', status: 'confirmed', start_time: '11:00:00', end_time: '13:00:00' },
      ],
    })

    await expect(
      service.confirm({ venueId: 'venue-1', bookingId: 'booking-1', adminUserId: 'admin-1' })
    ).rejects.toMatchObject({
      statusCode: 409,
      message: 'This time overlaps a confirmed booking, 11:00 AM–1:00 PM PT.',
    })
    expect(admin.bookingUpdate).not.toHaveBeenCalled()
    expect(admin.auditInsert).not.toHaveBeenCalled()
    expect(confirmationEmail.sendIfNeeded).not.toHaveBeenCalled()
  })

  it.each([
    ['ends when the request starts', { start_time: '08:00:00', end_time: '10:00:00' }],
    ['starts when the request ends', { start_time: '12:00:00', end_time: '13:00:00' }],
    ['is only pending', { status: 'pending' }],
    ['is cancelled', { status: 'cancelled' }],
    ['is on another date', { date: '2026-11-29' }],
    ['is at another venue', { venue_id: 'venue-2' }],
  ])('confirms when the other booking %s', async (_case, other) => {
    const { service } = setup({
      booking: pendingBooking,
      updatedBooking: { ...pendingBooking, status: 'confirmed' },
      otherBookings: [{ ...pendingBooking, id: 'booking-2', status: 'confirmed', ...other }],
    })

    const result = await service.confirm({ venueId: 'venue-1', bookingId: 'booking-1', adminUserId: 'admin-1' })

    expect(result.booking.status).toBe('confirmed')
  })

  it('still declines a request that overlaps a confirmed booking', async () => {
    const { service } = setup({
      booking: pendingBooking,
      updatedBooking: { ...pendingBooking, status: 'cancelled' },
      otherBookings: [{ ...pendingBooking, id: 'booking-2', status: 'confirmed' }],
    })

    const result = await service.decline({ venueId: 'venue-1', bookingId: 'booking-1', adminUserId: 'admin-1' })

    expect(result.booking.status).toBe('cancelled')
  })

  const confirmedBooking = { ...pendingBooking, date: '2099-11-28', status: 'confirmed' }
  const input = { venueId: 'venue-1', bookingId: 'booking-1', adminUserId: 'admin-1' }

  it.each([
    ['a stale decline after confirmation', confirmedBooking, {}],
    ['a cancellation for a pending request', pendingBooking, { cancelConfirmed: true }],
  ] as const)('rejects %s without side effects', async (_, booking, intent) => {
    const { service, admin, requestEmail } = setup({ booking })

    await expect(service.decline({ ...input, ...intent })).rejects.toMatchObject({ statusCode: 409 })
    expect(admin.bookingUpdate).not.toHaveBeenCalled()
    expect(admin.auditInsert).not.toHaveBeenCalled()
    expect(requestEmail.sendDeclined).not.toHaveBeenCalled()
  })

  it.each(['paid', 'authorized', 'pending'])('blocks cancellation with a %s payment after a venue mode change', async status => {
    const { service, admin, requestEmail } = setup({
      booking: confirmedBooking,
      payments: [{ booking_id: 'booking-1', status: 'failed' }, { booking_id: 'booking-1', status }],
    })

    await expect(service.decline({ ...input, cancelConfirmed: true })).rejects.toMatchObject({
      statusCode: 409,
      message: 'This booking has an active payment. Resolve the payment or refund first, then retry.',
    })
    expect(admin.bookingUpdate).not.toHaveBeenCalled()
    expect(admin.auditInsert).not.toHaveBeenCalled()
    expect(requestEmail.sendDeclined).not.toHaveBeenCalled()
  })

  it('blocks partially refunded bookings that still have a balance', async () => {
    const { service, admin, requestEmail } = setup({
      booking: confirmedBooking,
      payments: [{ booking_id: 'booking-1', status: 'refunded', amount: 100, refund_amount: 20 }],
    })

    await expect(service.decline({ ...input, cancelConfirmed: true })).rejects.toMatchObject({ statusCode: 409 })
    expect(admin.bookingUpdate).not.toHaveBeenCalled()
    expect(requestEmail.sendDeclined).not.toHaveBeenCalled()
  })

  it('unblocks cancellation when Stripe advances a partial refund to the full total', async () => {
    const payment = { booking_id: 'booking-1', status: 'paid', amount: 100, refund_amount: null as number | null }
    const { service, admin } = setup({ booking: confirmedBooking, payments: [payment] })
    const applied: number[] = []
    const query = {
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: payment, error: null }) }),
      }),
      update: (values: { status: string; refund_amount: number }) => ({
        or: (filter: string) => ({
          eq: async (column: string, id: string) => {
            expect([column, id]).toEqual(['stripe_payment_intent_id', 'pi_1'])
            expect(filter).toBe(`refund_amount.is.null,refund_amount.lt.${values.refund_amount}`)
            if (payment.refund_amount === null || payment.refund_amount < values.refund_amount) {
              Object.assign(payment, values)
              applied.push(values.refund_amount)
              return { count: 1, error: null }
            }
            return { count: 0, error: null }
          },
        }),
      }),
    }
    const from = jest.fn().mockReturnValue(query)
    jest.mocked(createAdminClient).mockReturnValue({ from } as never)
    const payments = new PaymentService()

    await payments.processRefundWebhook('pi_1', 2000)
    expect(from).toHaveBeenCalledWith('payments')
    expect(payment).toMatchObject({ status: 'refunded', refund_amount: 20 })
    await expect(service.decline({ ...input, cancelConfirmed: true })).rejects.toMatchObject({ statusCode: 409 })
    expect(admin.bookingUpdate).not.toHaveBeenCalled()

    await payments.processRefundWebhook('pi_1', 10000)
    await payments.processRefundWebhook('pi_1', 10000)
    await payments.processRefundWebhook('pi_1', 2000)
    expect(applied).toEqual([20, 100])
    await service.decline({ ...input, cancelConfirmed: true })
    expect(admin.bookingUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }))
  })

  it('allows cancellation after a full refund', async () => {
    const { service, admin } = setup({
      booking: confirmedBooking,
      payments: [{ booking_id: 'booking-1', status: 'refunded', amount: 100, refund_amount: 100 }],
    })

    await service.decline({ ...input, cancelConfirmed: true })
    expect(admin.bookingUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }))
  })

  it('does not cancel if payment verification fails', async () => {
    const { service, admin, requestEmail } = setup({
      booking: confirmedBooking, paymentError: { message: 'lookup failed' },
    })

    await expect(service.decline({ ...input, cancelConfirmed: true })).rejects.toThrow('lookup failed')
    expect(admin.bookingUpdate).not.toHaveBeenCalled()
    expect(requestEmail.sendDeclined).not.toHaveBeenCalled()
  })

  it('cancels a confirmed booking, logs it as cancelled by the venue, and emails the renter', async () => {
    const confirmed = { ...pendingBooking, date: '2099-11-28', status: 'confirmed' }
    const { service, admin, requestEmail } = setup({
      booking: confirmed,
      updatedBooking: { ...confirmed, status: 'cancelled' },
    })

    const result = await service.decline({
      venueId: 'venue-1',
      bookingId: 'booking-1',
      adminUserId: 'admin-1',
      cancelConfirmed: true,
      reason: 'Gym floor repairs',
    })

    expect(admin.bookingUpdate).toHaveBeenCalledWith(expect.objectContaining({ status: 'cancelled' }))
    expect(admin.updateEqStatus).toHaveBeenCalledWith('status', 'confirmed')
    expect(admin.auditInsert).toHaveBeenCalledWith(expect.objectContaining({
      new_values: expect.objectContaining({
        request_decision: 'cancelled_by_venue',
        decline_reason: 'Gym floor repairs',
      }),
    }))
    expect(requestEmail.sendDeclined).toHaveBeenCalledWith('booking-1', 'Gym floor repairs', { wasConfirmed: true })
    expect(result).toMatchObject({ previousStatus: 'confirmed', emailSent: true })
  })

  it('refuses to cancel a confirmed booking that has already started', async () => {
    const { service, admin } = setup({ booking: { ...pendingBooking, date: '2020-01-01', status: 'confirmed' } })

    await expect(
      service.decline({ ...input, cancelConfirmed: true })
    ).rejects.toMatchObject({ statusCode: 400, message: 'This booking has already started' })
    expect(admin.bookingUpdate).not.toHaveBeenCalled()
  })

  it('refuses to cancel a completed booking', async () => {
    const { service, admin } = setup({ booking: { ...pendingBooking, date: '2099-11-28', status: 'completed' } })

    await expect(
      service.decline({ ...input, cancelConfirmed: true })
    ).rejects.toMatchObject({ statusCode: 409 })
    expect(admin.bookingUpdate).not.toHaveBeenCalled()
  })

  it('returns not found for a missing booking', async () => {
    const { service } = setup({ booking: null })

    await expect(
      service.confirm({ venueId: 'venue-1', bookingId: 'missing', adminUserId: 'admin-1' })
    ).rejects.toMatchObject({ statusCode: 404 })
  })
})
