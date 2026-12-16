/**
 * @jest-environment node
 *
 * A saved booking or checkout must be reported as saved, whatever PostHog does.
 */

const mockCapture = jest.fn()
const mockFlush = jest.fn()
const mockAfter = jest.fn()
const mockBookingService = {
  createBooking: jest.fn(),
  cancelBooking: jest.fn(),
  confirmBooking: jest.fn(),
}

jest.mock('next/server', () => ({
  ...jest.requireActual('next/server'),
  after: (task: () => Promise<void>) => mockAfter(task),
}))
jest.mock('@/lib/posthog-server', () => ({
  getPostHogClient: () => ({ capture: mockCapture, flush: mockFlush }),
}))
jest.mock('@/services/bookingService', () => ({
  BookingService: function BookingService() {
    return mockBookingService
  },
}))
jest.mock('@/services/paymentService', () => ({
  PaymentService: class {
    createCheckoutSession = async () => ({ url: 'https://stripe.test', sessionId: 'cs_1', paymentId: 'payment-1' })
  },
}))
jest.mock('@/middleware/authMiddleware', () => ({ requireAuth: async () => ({ userId: 'user-1' }) }))
jest.mock('@/middleware/rbacMiddleware', () => ({
  requireBookingAccess: jest.fn(),
  requireRenterOrOwner: jest.fn(),
}))
jest.mock('@/middleware/validationMiddleware', () => ({
  validateRequest: async (request: Request) => request.json(),
  validateQuery: jest.fn(),
}))
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }))

import { NextRequest } from 'next/server'
import { POST as createBooking } from '../route'
import { POST as cancelBooking } from '../[id]/cancel/route'
import { POST as confirmBooking } from '../[id]/confirm/route'
import { POST as createCheckout } from '../../payments/checkout/route'

const booking = { id: 'booking-1', venue_id: 'venue-1', date: '2027-01-05', total_amount: 100, status: 'pending' }
const context = { params: Promise.resolve({ id: 'booking-1' }) }
const request = () =>
  new NextRequest('http://localhost/api', { method: 'POST', body: JSON.stringify({ booking_id: 'booking-1' }) })

const routes = [
  { event: 'booking_created', status: 201, call: () => createBooking(request()) },
  { event: 'booking_cancelled', status: 200, call: () => cancelBooking(request(), context) },
  { event: 'booking_confirmed', status: 200, call: () => confirmBooking(request(), context) },
  { event: 'checkout_session_created', status: 200, call: () => createCheckout(request()) },
]

describe.each(routes)('$event analytics', ({ event, status, call }) => {
  beforeEach(() => {
    jest.resetAllMocks()
    mockBookingService.createBooking.mockResolvedValue(booking)
    mockBookingService.confirmBooking.mockResolvedValue(booking)
    mockBookingService.cancelBooking.mockResolvedValue({ booking, refundIssued: false })
    jest.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => jest.restoreAllMocks())

  it('responds before anything is sent to PostHog, then sends the event', async () => {
    const response = await call()

    expect(response.status).toBe(status)
    expect(mockFlush).not.toHaveBeenCalled()

    await mockAfter.mock.calls[0][0]()
    expect(mockCapture).toHaveBeenCalledWith(expect.objectContaining({ distinctId: 'user-1', event }))
    expect(mockFlush).toHaveBeenCalledTimes(1)
  })

  it('still succeeds when PostHog fails', async () => {
    mockFlush.mockRejectedValue(new Error('PostHog unavailable'))

    const response = await call()

    expect(response.status).toBe(status)
    await expect(mockAfter.mock.calls[0][0]()).resolves.toBeUndefined()
    expect(console.error).toHaveBeenCalledWith(`Failed to capture ${event}`, expect.any(Error))
  })
})
