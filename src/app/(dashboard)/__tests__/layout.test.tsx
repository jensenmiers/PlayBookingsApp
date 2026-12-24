import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import DashboardLayout from '../layout'

const mockPush = jest.fn()
const mockSignOut = jest.fn()
const mockRouter = { push: mockPush, refresh: jest.fn(), replace: jest.fn() }

jest.mock('next/navigation', () => ({ useRouter: () => mockRouter, usePathname: () => '/dashboard' }))
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signOut: mockSignOut } }),
}))
jest.mock('@/components/layout/navigation', () => ({ Navigation: () => null }))
jest.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => ({
    user: { id: 'owner-1', email: 'owner@example.com', is_venue_owner: true },
    loading: false,
  }),
}))

it('forgets saved request details when signing out from the dashboard', async () => {
  window.sessionStorage.setItem('play-bookings-request-draft', JSON.stringify({ venueId: 'venue-1', phone: '323-555-0199' }))
  render(<DashboardLayout>content</DashboardLayout>)

  fireEvent.click(screen.getByRole('button', { name: 'Sign Out' }))

  await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/'))
  expect(mockSignOut).toHaveBeenCalledTimes(1)
  expect(window.sessionStorage.getItem('play-bookings-request-draft')).toBeNull()
})
