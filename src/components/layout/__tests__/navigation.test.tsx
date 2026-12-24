import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { Navigation } from '../navigation'

const mockPush = jest.fn()
const mockRefresh = jest.fn()
const mockOpenAuthModal = jest.fn()
const mockUseCurrentUser = jest.fn()
const mockToast = jest.fn()

let mockPathname = '/'

jest.mock('next/link', () => ({
  __esModule: true,
  default: ({
    href,
    className,
    children,
    ...props
  }: {
    href: string
    className?: string
    children: ReactNode
  }) => (
    <a href={href} className={className} {...props}>
      {children}
    </a>
  ),
}))

jest.mock('next/image', () => ({
  __esModule: true,
  default: ({ alt, src }: { alt: string; src: string }) => (
    <div role="img" aria-label={alt} data-src={src} />
  ),
}))

jest.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mockPush,
    refresh: mockRefresh,
  }),
  usePathname: () => mockPathname,
}))

jest.mock('@/hooks/useCurrentUser', () => ({
  useCurrentUser: () => mockUseCurrentUser(),
}))

jest.mock('@/contexts/AuthModalContext', () => ({
  useAuthModal: () => ({
    openAuthModal: mockOpenAuthModal,
  }),
}))

jest.mock('@/components/ui/use-toast', () => ({
  toast: (args: unknown) => mockToast(args),
}))

const mockSignOut = jest.fn()
jest.mock('@/lib/supabase/client', () => ({
  createClient: () => ({ auth: { signOut: mockSignOut } }),
}))

describe('Navigation', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockPathname = '/'
    mockUseCurrentUser.mockReturnValue({
      user: null,
      loading: false,
      error: null,
    })
  })

  it('renders the logo home link with accessible name', () => {
    render(<Navigation />)

    const homeLink = screen.getByRole('link', { name: 'Play Bookings home' })
    expect(homeLink).toHaveAttribute('href', '/')
    expect(screen.getByRole('img', { name: 'Play Bookings' })).toHaveAttribute(
      'data-src',
      '/play_bookings_logo_white.png'
    )
  })

  it('applies active pill styling to Next Availability when pathname is /search', () => {
    mockPathname = '/search'

    render(<Navigation />)

    const nextAvailabilityLink = screen.getByRole('link', { name: 'Next Availability' })
    expect(nextAvailabilityLink.className).toContain('bg-secondary-50/10')
    expect(nextAvailabilityLink.className).toContain('rounded-full')
    expect(nextAvailabilityLink.className).toContain('text-secondary-50')
  })

  it('applies inactive styling to For Renters on host landing page', () => {
    mockPathname = '/become-a-host'

    render(<Navigation />)

    const forRentersLink = screen.getByRole('link', { name: 'For Renters' })
    expect(forRentersLink.className).toContain('text-secondary-50/70')
    expect(forRentersLink.className).toContain('hover:text-primary-400')
    expect(forRentersLink.className).not.toContain('bg-secondary-50/10')
  })

  it('hides discovery links from the signed-out homepage navbar', () => {
    render(<Navigation />)

    expect(screen.queryByRole('link', { name: 'Next Availability' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'All Courts' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Join' })).toBeInTheDocument()
  })

  it('keeps discovery links in the signed-out navbar on internal renter pages', () => {
    mockPathname = '/search'

    render(<Navigation />)

    expect(screen.getByRole('link', { name: 'Next Availability' })).toHaveAttribute(
      'href',
      '/search'
    )
    expect(screen.getByRole('link', { name: 'All Courts' })).toHaveAttribute('href', '/venues')
  })

  it('shows All Courts in the signed-out guest dropdown', () => {
    render(<Navigation />)

    fireEvent.click(screen.getByRole('button', { name: 'Join' }))

    const allCourtsLinks = screen.getAllByRole('link', { name: 'All Courts' })

    expect(allCourtsLinks).toHaveLength(1)
    expect(allCourtsLinks.every((link) => link.getAttribute('href') === '/venues')).toBe(true)
  })

  it('shows All Courts in the signed-out mobile menu', () => {
    render(<Navigation />)

    const mobileMenuButton = screen.getByRole('button', { name: 'Open navigation menu' })

    expect(mobileMenuButton).toHaveAttribute('aria-expanded', 'false')
    expect(mobileMenuButton.className).toContain('size-12')
    expect(mobileMenuButton.querySelector('svg')?.className.baseVal).toContain('size-7')

    fireEvent.click(mobileMenuButton)

    expect(screen.getByRole('button', { name: 'Close navigation menu' })).toHaveAttribute(
      'aria-expanded',
      'true'
    )

    const allCourtsLinks = screen.getAllByRole('link', { name: 'All Courts' })

    expect(allCourtsLinks).toHaveLength(1)
    expect(allCourtsLinks.every((link) => link.getAttribute('href') === '/venues')).toBe(true)
  })

  it('shows All Courts in the signed-out host landing navbar', () => {
    mockPathname = '/become-a-host'

    render(<Navigation />)

    const allCourtsLinks = screen.getAllByRole('link', { name: 'All Courts' })

    expect(allCourtsLinks).toHaveLength(1)
    expect(allCourtsLinks[0]).toHaveAttribute('href', '/venues')
  })

  it('shows upcoming notice instead of opening host auth from host landing nav CTA', () => {
    mockPathname = '/become-a-host'

    render(<Navigation />)

    fireEvent.click(screen.getByRole('button', { name: 'Get Started' }))

    expect(mockOpenAuthModal).not.toHaveBeenCalled()
    expect(mockToast).toHaveBeenCalledWith(
      expect.objectContaining({
        title: expect.stringMatching(/coming soon|upcoming/i),
      })
    )
  })

  it('opens mixed account auth from the guest navbar entry', () => {
    render(<Navigation />)

    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    fireEvent.click(screen.getByRole('button', { name: 'Join or sign in' }))

    expect(mockOpenAuthModal).toHaveBeenCalledWith(
      expect.objectContaining({
        entryMode: 'mixed',
      })
    )
  })

  it('does not expose removed /calendar route for venue owners', () => {
    mockUseCurrentUser.mockReturnValue({
      user: {
        id: 'owner-1',
        email: 'owner@example.com',
        first_name: 'Owner',
        last_name: 'User',
        avatar_url: null,
        is_venue_owner: true,
      },
      loading: false,
      error: null,
    })

    const { container } = render(<Navigation />)

    fireEvent.click(screen.getByRole('button', { name: /owner user/i }))
    const mobileMenuButton = screen
      .getAllByRole('button')
      .find((button) => button.className.includes('md:hidden'))
    if (mobileMenuButton) {
      fireEvent.click(mobileMenuButton)
    }

    expect(container.querySelector('a[href=\"/calendar\"]')).toBeNull()
  })

  it('shows a Profile link in the signed-in user dropdown', () => {
    mockUseCurrentUser.mockReturnValue({
      user: {
        id: 'renter-1',
        email: 'renter@example.com',
        first_name: 'Renter',
        last_name: 'User',
        avatar_url: null,
        is_venue_owner: false,
      },
      loading: false,
      error: null,
    })

    render(<Navigation />)

    fireEvent.click(screen.getByRole('button', { name: /renter user/i }))

    expect(screen.getByRole('link', { name: 'Profile' })).toHaveAttribute('href', '/profile')
  })

  it('forgets saved request details when signing out', async () => {
    mockUseCurrentUser.mockReturnValue({
      user: { id: 'renter-1', email: 'renter@example.com', first_name: 'Renter', last_name: 'User' },
      loading: false,
      error: null,
    })
    window.sessionStorage.setItem('play-bookings-request-draft', JSON.stringify({ venueId: 'venue-1', phone: '323-555-0199' }))
    render(<Navigation />)

    fireEvent.click(screen.getByRole('button', { name: /renter user/i }))
    fireEvent.click(screen.getByRole('button', { name: 'Log Out' }))

    await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/'))
    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(window.sessionStorage.getItem('play-bookings-request-draft')).toBeNull()
  })
})
