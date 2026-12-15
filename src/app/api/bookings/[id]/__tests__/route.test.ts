/**
 * @jest-environment node
 */

jest.mock('@/services/bookingService', () => ({ BookingService: jest.fn() }))
jest.mock('@/middleware/authMiddleware', () => ({ requireAuth: jest.fn() }))
jest.mock('@/middleware/rbacMiddleware', () => ({ requireBookingAccess: jest.fn() }))
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }))

import * as route from '../route'

describe('/api/bookings/:id', () => {
  it('exposes only read and cancel; status changes go through the confirm and cancel routes', () => {
    expect(Object.keys(route).sort()).toEqual(['DELETE', 'GET'])
  })
})
