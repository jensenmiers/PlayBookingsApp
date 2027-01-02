import {
  BookingRequestEmailService,
  type BookingRequestEmailRecord,
} from '../bookingRequestEmailService'
import type { BookingEmailConfig, ResendEmailClient } from '../bookingConfirmationEmailService'

const record: BookingRequestEmailRecord = {
  bookingId: 'booking-1',
  renterEmail: 'renter@example.com',
  renterName: 'Sam Rivera',
  renterFirstName: 'Sam',
  renterPhone: '323-555-0100',
  venueName: 'First Presbyterian Church of Hollywood',
  date: '2026-11-28',
  startTime: '08:00:00',
  endTime: '10:00:00',
  totalAmount: 120,
  activity: 'Pickup run',
  notes: 'Ten of us, half court is fine.',
  insuranceRequired: true,
}

const baseConfig: BookingEmailConfig = {
  apiKey: 'test-key',
  from: 'Play Bookings <bookings@example.com>',
  replyTo: 'jensen@playbookings.com',
  bcc: ['jensen@playbookings.com', 'jensenmiers@gmail.com'],
  overrideTo: null,
  appUrl: 'https://www.playbookings.com',
}

function setup(
  config: Partial<BookingEmailConfig> = {},
  sendImpl?: jest.Mock,
  overrides: Partial<BookingRequestEmailRecord> = {}
) {
  const send = sendImpl || jest.fn().mockResolvedValue({ data: { id: 'email-1' }, error: null })
  const resend = { emails: { send } } as unknown as ResendEmailClient
  const service = new BookingRequestEmailService({
    store: { getByBookingId: jest.fn().mockResolvedValue({ ...record, ...overrides }) },
    resend,
    config: { ...baseConfig, ...config },
  })
  return { service, send }
}

describe('BookingRequestEmailService', () => {
  it('sends the admins an action-needed notice with the request, the renter and next steps', async () => {
    const { service, send } = setup()

    await service.sendRequestReceived('booking-1')

    const [adminPayload, adminOptions] = send.mock.calls[0]
    expect(adminPayload.to).toEqual(['jensen@playbookings.com', 'jensenmiers@gmail.com'])
    expect(adminPayload.replyTo).toBe('jensen@playbookings.com')
    expect(adminPayload.subject).toBe(
      'ACTION NEEDED: new court request from Sam Rivera, Sat, Nov 28, 8:00 AM–10:00 AM PT'
    )
    expect(adminPayload.text).toContain('NEW COURT REQUEST: ACTION NEEDED')
    expect(adminPayload.text).toContain('Sam Rivera wants to book First Presbyterian Church of Hollywood.')
    expect(adminPayload.text).toContain(
      "They are not booked yet. They've been told they'll get an answer by email within 24 hours."
    )
    expect(adminPayload.text).toContain('Estimate: $120.00 at $60.00/hr. No payment taken.')
    expect(adminPayload.text).toContain('Email:  renter@example.com')
    expect(adminPayload.text).toContain('Phone:  323-555-0100')
    expect(adminPayload.text).toContain('1. Check this time with First Presbyterian Church of Hollywood.')
    expect(adminPayload.text).toContain('https://www.playbookings.com/super-admin')
    expect(adminOptions).toEqual({ idempotencyKey: 'booking-request-admin/booking-1' })
  })

  describe('block to forward to the church', () => {
    const forwardBlock = (text: string) =>
      text.split('--- FORWARD TO THE CHURCH ---\n')[1]?.split('\n--- END ---')[0]

    it('has a fixed format with only the renter first name as contact', async () => {
      const { service, send } = setup()

      await service.sendRequestReceived('booking-1')

      const block = forwardBlock(send.mock.calls[0][0].text)
      expect(block).toBe([
        'Name:       Sam',
        'Date:       Saturday, November 28, 2026',
        'Time:       8:00 AM–10:00 AM PT',
        'Hours:      2',
        'Activity:   Pickup run',
        'Message:    Ten of us, half court is fine.',
        "Insurance:  First Presbyterian Church of Hollywood must be listed as an additional insured on the renter's policy.",
      ].join('\n'))
    })

    it('keeps every line when the renter left details blank', async () => {
      const { service, send } = setup({}, undefined, { renterFirstName: null, activity: null, notes: null })

      await service.sendRequestReceived('booking-1')

      const block = forwardBlock(send.mock.calls[0][0].text)
      expect(block).toContain('Name:       Not given')
      expect(block).toContain('Activity:   Not given')
      expect(block).toContain('Message:    None')
      expect(block).not.toContain('renter@example.com')
      expect(send.mock.calls[0][0].text).toContain('Check the Message line for contact details first.')
    })

    it('leaves out the insurance line when the venue does not require insurance', async () => {
      const { service, send } = setup({}, undefined, { insuranceRequired: false })

      await service.sendRequestReceived('booking-1')

      expect(forwardBlock(send.mock.calls[0][0].text)).not.toContain('Insurance')
    })
  })

  it('names the renter by email in the subject when they have no name on file', async () => {
    const send = jest.fn().mockResolvedValue({ data: { id: 'email-1' }, error: null })
    const service = new BookingRequestEmailService({
      store: { getByBookingId: jest.fn().mockResolvedValue({ ...record, renterName: null }) },
      resend: { emails: { send } } as unknown as ResendEmailClient,
      config: baseConfig,
    })

    await service.sendRequestReceived('booking-1')

    expect(send.mock.calls[0][0].subject).toContain('new court request from renter@example.com')
  })

  it('sends the renter a receipt saying they are not booked yet, copying both admins', async () => {
    const { service, send } = setup()

    await service.sendRequestReceived('booking-1')

    const [receiptPayload, receiptOptions] = send.mock.calls[1]
    expect(receiptPayload.to).toEqual(['renter@example.com'])
    expect(receiptPayload.bcc).toEqual(['jensen@playbookings.com', 'jensenmiers@gmail.com'])
    expect(receiptPayload.replyTo).toBe('jensen@playbookings.com')
    expect(receiptPayload.text).toContain("You're not booked yet")
    expect(receiptPayload.text).toContain("We'll check with the venue and email you an answer within 24 hours.")
    expect(receiptPayload.text).toContain('$120.00 (no payment taken)')
    expect(receiptPayload.subject).toBe('Request received: First Presbyterian Church of Hollywood, Saturday, November 28, 2026')
    expect(receiptPayload.text).toContain('Date: Saturday, November 28, 2026')
    expect(receiptOptions).toEqual({ idempotencyKey: 'booking-request-receipt/booking-1' })
  })

  it('routes both emails to the override address in test environments', async () => {
    const { service, send } = setup({ overrideTo: 'qa@example.com' })

    await service.sendRequestReceived('booking-1')

    expect(send.mock.calls[0][0].to).toEqual(['qa@example.com'])
    expect(send.mock.calls[1][0].to).toEqual(['qa@example.com'])
    expect(send.mock.calls[1][0].subject).toContain('[TEST for renter@example.com]')
    expect(send.mock.calls[1][0].bcc).toBeUndefined()
  })

  it('still sends the receipt when the admin notice fails, then reports the failure', async () => {
    const send = jest.fn()
      .mockResolvedValueOnce({ data: null, error: { message: 'rate limited' } })
      .mockResolvedValueOnce({ data: { id: 'email-2' }, error: null })
    const { service } = setup({}, send)

    await expect(service.sendRequestReceived('booking-1')).rejects.toThrow('admin notice: rate limited')
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('sends the decline to the renter with the reason, copying the admins', async () => {
    const { service, send } = setup()

    await service.sendDeclined('booking-1', 'The gym has a church event that morning.')

    const [payload, options] = send.mock.calls[0]
    expect(payload.to).toEqual(['renter@example.com'])
    expect(payload.bcc).toEqual(['jensen@playbookings.com', 'jensenmiers@gmail.com'])
    expect(payload.subject).toBe('Not available: First Presbyterian Church of Hollywood, Saturday, November 28, 2026')
    expect(payload.text).toContain('Date: Saturday, November 28, 2026')
    expect(payload.text).toContain('$120.00 (no payment taken)')
    expect(payload.text).toContain('The gym has a church event that morning.')
    expect(options).toEqual({ idempotencyKey: 'booking-request-declined/booking-1' })
  })

  it('tells the admins to free the court when a renter cancels a confirmed booking', async () => {
    const { service, send } = setup()

    await service.sendCancelledByRenter('booking-1', { wasConfirmed: true })

    const [payload, options] = send.mock.calls[0]
    expect(payload.to).toEqual(['jensen@playbookings.com', 'jensenmiers@gmail.com'])
    expect(payload.subject).toBe(
      'ACTION NEEDED: confirmed booking cancelled by Sam Rivera, Sat, Nov 28, 8:00 AM–10:00 AM PT'
    )
    expect(payload.text).toContain('Tell First Presbyterian Church of Hollywood the time is free again.')
    expect(payload.text).toContain('Email: renter@example.com')
    expect(payload.text).toContain('Phone: 323-555-0100')
    expect(options).toEqual({ idempotencyKey: 'booking-request-cancelled-admin/booking-1' })
  })

  it('tells the admins no answer is needed when a renter withdraws a pending request', async () => {
    const { service, send } = setup()

    await service.sendCancelledByRenter('booking-1', { wasConfirmed: false })

    const [payload] = send.mock.calls[0]
    expect(payload.subject).toBe('Request cancelled by Sam Rivera, Sat, Nov 28, 8:00 AM–10:00 AM PT')
    expect(payload.text).toContain('You no longer need to confirm or decline it.')
  })

  it('sends the renter a cancellation receipt, copying the admins', async () => {
    const { service, send } = setup()

    await service.sendCancelledByRenter('booking-1', { wasConfirmed: true })

    const [payload, options] = send.mock.calls[1]
    expect(payload.to).toEqual(['renter@example.com'])
    expect(payload.bcc).toEqual(['jensen@playbookings.com', 'jensenmiers@gmail.com'])
    expect(payload.subject).toBe('Cancelled: First Presbyterian Church of Hollywood, Saturday, November 28, 2026')
    expect(payload.text).toContain('Your booking is cancelled.')
    expect(options).toEqual({ idempotencyKey: 'booking-request-cancelled-receipt/booking-1' })
  })

  it('routes both cancellation emails to the override address in test environments', async () => {
    const { service, send } = setup({ overrideTo: 'qa@example.com' })

    await service.sendCancelledByRenter('booking-1', { wasConfirmed: false })

    expect(send.mock.calls.map(([payload]) => payload.to)).toEqual([['qa@example.com'], ['qa@example.com']])
    expect(send.mock.calls[1][0].bcc).toBeUndefined()
  })

  it('still sends the cancellation receipt when the admin notice fails, then reports the failure', async () => {
    const send = jest.fn()
      .mockResolvedValueOnce({ data: null, error: { message: 'rate limited' } })
      .mockResolvedValueOnce({ data: { id: 'email-2' }, error: null })
    const { service } = setup({}, send)

    await expect(
      service.sendCancelledByRenter('booking-1', { wasConfirmed: true })
    ).rejects.toThrow('admin notice: rate limited')
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('refuses to send without a Resend API key', async () => {
    const { service, send } = setup({ apiKey: '' })

    await expect(service.sendRequestReceived('booking-1')).rejects.toThrow('RESEND_API_KEY')
    expect(send).not.toHaveBeenCalled()
  })

  it('tells the renter a confirmed booking was cancelled by the venue, with the reason', async () => {
    const { service, send } = setup()

    await service.sendDeclined('booking-1', 'Gym floor repairs', { wasConfirmed: true })

    const [payload, options] = send.mock.calls[0]
    expect(payload.to).toEqual(['renter@example.com'])
    expect(payload.bcc).toEqual(['jensen@playbookings.com', 'jensenmiers@gmail.com'])
    expect(payload.subject).toBe('Booking cancelled: First Presbyterian Church of Hollywood, Saturday, November 28, 2026')
    expect(payload.text).toContain(
      'Sorry, First Presbyterian Church of Hollywood can no longer host your booking, so it is cancelled.'
    )
    expect(payload.text).toContain('Note from the venue: Gym floor repairs')
    expect(payload.text).toContain('Estimated total: $120.00')
    expect(payload.text).not.toMatch(/no payment taken/i)
    expect(options).toEqual({ idempotencyKey: 'booking-request-cancelled-by-venue/booking-1' })
  })
})
