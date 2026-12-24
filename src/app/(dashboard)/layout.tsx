'use client'

import type { ReactNode } from 'react'
import { useEffect } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { clearRequestsOnSignOut } from '@/lib/requestDraft'

import { SidebarNavigation } from '@/components/dashboard/sidebar-navigation'
import { Navigation } from '@/components/layout/navigation'
import { useCurrentUser } from '@/hooks/useCurrentUser'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faSpinner } from '@fortawesome/free-solid-svg-icons'

// Dashboard routes that are restricted to venue owners only
const VENUE_OWNER_ONLY_ROUTES = ['/dashboard', '/listings', '/payouts', '/messages', '/settings']

export default function DashboardLayout({
  children,
}: {
  children: ReactNode
}) {
  const router = useRouter()
  const pathname = usePathname()
  const { user, loading } = useCurrentUser()

  // Redirect unauthorized users or renters away from venue-owner-only routes
  useEffect(() => {
    if (loading) return

    const isVenueOwnerOnlyRoute = VENUE_OWNER_ONLY_ROUTES.some(
      (route) => pathname === route || pathname?.startsWith(`${route}/`)
    )

    if (isVenueOwnerOnlyRoute && !user?.is_venue_owner) {
      router.replace('/my-bookings')
    }
  }, [loading, user, pathname, router])

  const handleSignOut = async () => {
    clearRequestsOnSignOut()
    const supabase = createClient()
    await supabase.auth.signOut()
    router.push('/')
    router.refresh()
  }

  // Transform user for SidebarNavigation
  const sidebarUser = user
    ? {
        name: user.first_name && user.last_name
          ? `${user.first_name} ${user.last_name}`.trim()
          : user.email?.split('@')[0] || 'User',
        role: user.is_venue_owner ? 'Venue Owner' : user.is_renter ? 'Renter' : undefined,
        avatarUrl: undefined, // Can be extended later if avatar URLs are stored
      }
    : undefined

  // Show loading state
  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-4">
          <FontAwesomeIcon icon={faSpinner} className="animate-spin text-secondary-50/60" size="2x" />
          <p className="text-secondary-50/60">Loading...</p>
        </div>
      </div>
    )
  }

  // Check if trying to access venue-owner-only route without permission
  const isVenueOwnerOnlyRoute = VENUE_OWNER_ONLY_ROUTES.some(
    (route) => pathname === route || pathname?.startsWith(`${route}/`)
  )
  
  // Don't render content while redirect is happening
  if (isVenueOwnerOnlyRoute && !user?.is_venue_owner) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-4">
          <FontAwesomeIcon icon={faSpinner} className="animate-spin text-secondary-50/60" size="2x" />
          <p className="text-secondary-50/60">Redirecting...</p>
        </div>
      </div>
    )
  }

  // If user is a venue owner, show universal nav + sidebar layout
  if (user?.is_venue_owner) {
    return (
      <div className="min-h-screen bg-background">
        <Navigation />
        <div className="flex">
          <SidebarNavigation user={sidebarUser} onSignOut={handleSignOut} />
          <main className="flex-1 overflow-y-auto bg-background px-xl py-3xl lg:px-3xl">
            <div className="mx-auto max-w-7xl space-y-3xl">{children}</div>
          </main>
        </div>
      </div>
    )
  }

  // For renters (or non-venue owners), use universal navbar
  return (
    <div className="min-h-screen bg-background">
      <Navigation />
      <main className="mx-auto max-w-7xl px-xl py-3xl lg:px-3xl">
        <div className="space-y-3xl">{children}</div>
      </main>
    </div>
  )
}
