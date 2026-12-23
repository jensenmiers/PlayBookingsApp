/**
 * @jest-environment node
 */

import { ApiError } from '@/utils/errorHandling'

const mockRequireAuth = jest.fn()
const mockRequireSuperAdmin = jest.fn()
const mockConfirm = jest.fn()
const mockDecline = jest.fn()
const mockCapture = jest.fn()

jest.mock('@/middleware/authMiddleware', () => ({
  requireAuth: () => mockRequireAuth(),
}))
jest.mock('@/lib/superAdmin', () => ({
  requireSuperAdmin: (...args: unknown[]) => mockRequireSuperAdmin(...args),
}))
jest.mock('next/server', () => ({
  after: (task: () => Promise<void>) => task(),
}))
jest.mock('@/lib/posthog-server', () => ({
  getPostHogClient: () => ({ capture: mockCapture, flush: jest.fn().mockResolvedValue(undefined) }),
}))
jest.mock('@/services/bookingRequestService', () => ({
  BookingRequestService: jest.fn().mockImplementation(() => ({
    confirm: (...args: unknown[]) => mockConfirm(...args),
    decline: (...args: unknown[]) => mockDecline(...args),
  })),
}))

import { POST as confirmPOST } from '../route'
import { POST as declinePOST } from '../../decline-request/route'

const context = { params: Promise.resolve({ id: 'venue-1', bookingId: 'booking-1' }) }

function post(body?: unknown) {
  return new Request('http://localhost/api/admin/venues/venue-1/bookings/booking-1/x', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  })
}

describe('booking request decision routes', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockRequireAuth.mockResolvedValue({ userId: 'admin-1', email: 'admin@example.com' })
    mockRequireSuperAdmin.mockReturnValue(undefined)
  })

  it('confirms a request as the signed-in super admin', async () => {
    mockConfirm.mockResolvedValue({
      booking: { id: 'booking-1', status: 'confirmed' },
      emailSent: true,
      answerMinutes: 95,
    })

    const response = await confirmPOST(post(), context)
    const json = await response.json()

    expect(response.status).toBe(200)
    expect(mockConfirm).toHaveBeenCalledWith({ venueId: 'venue-1', bookingId: 'booking-1', adminUserId: 'admin-1' })
    expect(json.message).toBe('Request confirmed')
    expect(mockCapture).toHaveBeenCalledWith(expect.objectContaining({
      event: 'booking_request_confirmed',
      properties: expect.objectContaining({ answer_minutes: 95 }),
    }))
  })

  it('says so when the confirmation email was not sent', async () => {
    mockConfirm.mockResolvedValue({ booking: { id: 'booking-1', status: 'confirmed' }, emailSent: false })

    const json = await (await confirmPOST(post(), context)).json()

    expect(json.message).toBe('Request confirmed, but the email was not sent')
  })

  it('rejects people who are not super admins', async () => {
    mockRequireSuperAdmin.mockImplementation(() => {
      throw new ApiError(403, 'Forbidden', 'FORBIDDEN')
    })

    const response = await confirmPOST(post(), context)

    expect(response.status).toBe(403)
    expect(mockConfirm).not.toHaveBeenCalled()
  })

  it('declines with an optional reason', async () => {
    mockDecline.mockResolvedValue({ booking: { id: 'booking-1', status: 'cancelled' }, emailSent: true })

    const response = await declinePOST(post({ category: 'other', reason: '  Church event  ' }), context)

    expect(response.status).toBe(200)
    expect(mockDecline).toHaveBeenCalledWith({
      venueId: 'venue-1',
      bookingId: 'booking-1',
      adminUserId: 'admin-1',
      category: 'other',
      reason: 'Church event',
    })
  })

  it('passes the decline category on and reports it with the answer time', async () => {
    mockDecline.mockResolvedValue({
      booking: { id: 'booking-1', status: 'cancelled' },
      previousStatus: 'pending',
      emailSent: true,
      answerMinutes: 95,
    })

    const response = await declinePOST(post({ category: 'time_unavailable' }), context)

    expect(response.status).toBe(200)
    expect(mockDecline).toHaveBeenCalledWith(expect.objectContaining({ category: 'time_unavailable' }))
    expect(mockCapture).toHaveBeenCalledWith(expect.objectContaining({
      event: 'booking_request_declined',
      properties: expect.objectContaining({ answer_minutes: 95, decline_category: 'time_unavailable' }),
    }))
  })

  it('reports no decline category when a confirmed booking is cancelled', async () => {
    mockDecline.mockResolvedValue({
      booking: { id: 'booking-1', status: 'cancelled' },
      previousStatus: 'confirmed',
      emailSent: true,
      answerMinutes: null,
    })

    await declinePOST(post({ cancelConfirmed: true, category: 'other' }), context)

    expect(mockCapture.mock.calls[0][0].properties.decline_category).toBeUndefined()
  })

  it('rejects an unknown decline category', async () => {
    const response = await declinePOST(post({ category: 'weather' }), context)

    expect(response.status).toBe(400)
    expect((await response.json()).error.message).toBe('Unknown decline category')
    expect(mockDecline).not.toHaveBeenCalled()
  })

  it('says the booking was cancelled when the declined booking was already confirmed', async () => {
    mockDecline.mockResolvedValue({
      booking: { id: 'booking-1', status: 'cancelled' },
      previousStatus: 'confirmed',
      emailSent: true,
    })

    const json = await (await declinePOST(post({ cancelConfirmed: true }), context)).json()

    expect(mockDecline).toHaveBeenCalledWith(expect.objectContaining({ cancelConfirmed: true }))

    expect(json.message).toBe('Booking cancelled')
    expect(mockCapture).toHaveBeenCalledWith(expect.objectContaining({
      event: 'booking_request_declined',
      properties: expect.objectContaining({ was_confirmed: true }),
    }))
  })

  it('rejects non-boolean cancellation intent', async () => {
    expect((await declinePOST(post({ cancelConfirmed: 'true' }), context)).status).toBe(400)
    expect(mockDecline).not.toHaveBeenCalled()
  })

  it.each([undefined, { reason: 'Duplicate' }, { cancelConfirmed: false }])(
    'rejects a decline without a category (%j)',
    async body => {
      const response = await declinePOST(post(body), context)

      expect(response.status).toBe(400)
      expect((await response.json()).error.message).toBe('Decline category is required')
      expect(mockDecline).not.toHaveBeenCalled()
      expect(mockCapture).not.toHaveBeenCalled()
    }
  )

  it('rejects a reason over 500 characters and a body that is not JSON', async () => {
    expect((await declinePOST(post({ reason: 'x'.repeat(501) }), context)).status).toBe(400)
    expect((await declinePOST(post('not json'), context)).status).toBe(400)
    expect(mockDecline).not.toHaveBeenCalled()
  })

  it('still answers when analytics fails', async () => {
    mockConfirm.mockResolvedValue({ booking: { id: 'booking-1', status: 'confirmed' }, emailSent: true })
    mockCapture.mockImplementation(() => {
      throw new Error('PostHog down')
    })
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})

    const response = await confirmPOST(post(), context)

    expect(response.status).toBe(200)
    consoleError.mockRestore()
  })
})
