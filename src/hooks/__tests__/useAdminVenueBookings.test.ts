import { renderHook, waitFor } from '@testing-library/react'
import { useAdminVenueBookings } from '../useAdminVenueBookings'

const mockFetch = jest.fn()
global.fetch = mockFetch

it.each([
  ['cancel', { cancelConfirmed: true }],
  ['decline', {}],
] as const)('sends the correct intent for %s without a reason', async (decision, body) => {
  mockFetch.mockResolvedValue({ ok: true, json: async () => ({ success: true, data: [] }) })
  const { result } = renderHook(() => useAdminVenueBookings('venue-1'))
  await waitFor(() => expect(result.current.data).toEqual([]))

  await result.current.decideRequest('booking-1', decision)

  expect(mockFetch).toHaveBeenLastCalledWith(
    '/api/admin/venues/venue-1/bookings/booking-1/decline-request',
    expect.objectContaining({ method: 'POST', body: JSON.stringify(body) })
  )
})

it('sends the decline category with the reason', async () => {
  mockFetch.mockResolvedValue({ ok: true, json: async () => ({ success: true, data: [] }) })
  const { result } = renderHook(() => useAdminVenueBookings('venue-1'))
  await waitFor(() => expect(result.current.data).toEqual([]))

  await result.current.decideRequest('booking-1', 'decline', 'Church event', 'time_unavailable')

  expect(mockFetch).toHaveBeenLastCalledWith(
    '/api/admin/venues/venue-1/bookings/booking-1/decline-request',
    expect.objectContaining({ body: JSON.stringify({ reason: 'Church event', category: 'time_unavailable' }) })
  )
})
