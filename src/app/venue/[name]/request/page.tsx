import { notFound, redirect } from 'next/navigation'
import type { Metadata } from 'next'
import { Navigation } from '@/components/layout/navigation'
import { RequestToBookPage } from '@/components/venue/request-to-book/request-to-book-page'
import { createPublicServerClient } from '@/lib/supabase/public-server'
import { findVenueAdminConfigByVenueId, findVenueBySlug, findVenueMetadataBySlug } from '@/lib/venuePage'
import { getRequestSchedule } from '@/services/requestWindowService'
import { resolveVenueBookingMode } from '@/lib/booking-mode'
import type { Venue } from '@/types'

type PageProps = {
  params: Promise<{ name: string }>
  searchParams: Promise<{ date?: string; start?: string; end?: string }>
}

/** Names the venue, so a link pasted into a group chat says what it is for. */
export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { name: slug } = await params
  const venue = await findVenueMetadataBySlug(createPublicServerClient(), slug)
  if (!venue) return { title: 'Request to book', robots: { index: false } }

  const title = `Request to book ${venue.name}`
  const description = 'Pick a time and send a request. The venue confirms by email.'
  const images = venue.primary_photo_url ? { images: [venue.primary_photo_url] } : {}
  return {
    title,
    description,
    robots: { index: false },
    openGraph: { title, description, type: 'website', ...images },
    twitter: { card: 'summary_large_image', title, description, ...images },
  }
}

export default async function VenueRequestPage({ params, searchParams }: PageProps) {
  const { name: slug } = await params
  const { date, start, end } = await searchParams
  const supabase = createPublicServerClient()

  const venue = await findVenueBySlug(supabase, slug)
  if (!venue) {
    notFound()
  }
  // Only request-to-book venues take requests; other venues book from their own page.
  if (resolveVenueBookingMode(venue as Venue) !== 'request_to_book') {
    redirect(`/venue/${slug}`)
  }

  const [venueAdminConfig, schedule] = await Promise.all([
    findVenueAdminConfigByVenueId(supabase, venue.id),
    getRequestSchedule(venue.id),
  ])

  return (
    <div className="min-h-screen bg-secondary-900">
      <Navigation />
      <RequestToBookPage
        venue={venue as Venue}
        venueSlug={slug}
        venueAdminConfig={venueAdminConfig}
        schedule={schedule}
        initial={{ date, startTime: start, endTime: end }}
      />
    </div>
  )
}
