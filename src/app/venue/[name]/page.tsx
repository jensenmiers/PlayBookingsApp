import { VenueDesignEditorial } from '@/components/venue/venue-design-editorial'
import { JsonLd } from '@/components/seo/json-ld'
import { getDateStringInTimeZone, addDaysToDateString, PLATFORM_TIME_ZONE } from '@/utils/dateHelpers'
import { createPublicServerClient } from '@/lib/supabase/public-server'
import { logPerformance, measureDurationMs, startMeasurement } from '@/lib/performance'
import { findVenueAdminConfigByVenueId, findVenueBySlug, findVenueMetadataBySlug } from '@/lib/venuePage'
import {
  buildVenueCanonicalPath,
  buildVenueSeoDescription,
  buildVenueSeoTitle,
  buildVenueSportsActivityJsonLd,
  venueToSeoMetadata,
} from '@/lib/venueSeo'
import { AvailabilityService, type UnifiedAvailableSlot } from '@/services/availabilityService'
import { getRequestSchedule, type RequestSchedule } from '@/services/requestWindowService'
import { resolveVenueBookingMode } from '@/lib/booking-mode'
import { getVenueEssentials } from '@/lib/venueEssentials'
import { notFound } from 'next/navigation'
import type { Metadata } from 'next'
import type { Venue } from '@/types'

export const revalidate = 300

const INITIAL_AVAILABILITY_DAYS = 7

type PageProps = { params: Promise<{ name: string }> }

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const metadataStartTime = startMeasurement()
  const { name: slug } = await params
  const supabase = createPublicServerClient()
  const venue = await findVenueMetadataBySlug(supabase, slug)

  logPerformance('venue-page-metadata', {
    slug,
    found: Boolean(venue),
    totalMs: measureDurationMs(metadataStartTime),
  })

  if (!venue) {
    return {
      title: 'Venue Not Found',
      description: 'Book venues on PlayBookings',
    }
  }

  const title = buildVenueSeoTitle(venue)
  const description = buildVenueSeoDescription(venue)
  const canonical = buildVenueCanonicalPath(slug)
  const ogImage = venue.primary_photo_url

  return {
    title,
    description,
    alternates: { canonical },
    openGraph: {
      title,
      description,
      url: canonical,
      type: 'website',
      ...(ogImage ? { images: [{ url: ogImage, width: 1200, height: 630, alt: venue.name }] } : {}),
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description,
      ...(ogImage ? { images: [ogImage] } : {}),
    },
  }
}

export default async function VenuePage({ params }: PageProps) {
  const pageStartTime = startMeasurement()
  const { name: slug } = await params
  const supabase = createPublicServerClient()

  const venueLookupStartTime = startMeasurement()
  const venue = await findVenueBySlug(supabase, slug)
  const venueLookupMs = measureDurationMs(venueLookupStartTime)

  if (!venue) {
    logPerformance('venue-page-load', {
      slug,
      found: false,
      venueLookupMs,
      totalMs: measureDurationMs(pageStartTime),
    })
    notFound()
  }

  const todayStr = getDateStringInTimeZone(new Date(), PLATFORM_TIME_ZONE)
  const dateFrom = todayStr
  const dateTo = addDaysToDateString(todayStr, INITIAL_AVAILABILITY_DAYS - 1)
  const isRequestToBook = resolveVenueBookingMode(venue as Venue) === 'request_to_book'

  const availabilityStartTime = startMeasurement()
  let initialAvailability: UnifiedAvailableSlot[] = []
  let initialPublishedThrough: string | null = null
  let initialAvailabilityFallback = false
  let requestSchedule: RequestSchedule | null = null

  const venueAdminConfigPromise = findVenueAdminConfigByVenueId(supabase, venue.id)
  let venueAdminConfig: Awaited<typeof venueAdminConfigPromise>

  if (isRequestToBook) {
    ;[venueAdminConfig, requestSchedule] = await Promise.all([
      venueAdminConfigPromise,
      getRequestSchedule(venue.id),
    ])
  } else {
    const availabilityService = new AvailabilityService({
      getClient: async () => supabase,
      onTiming: (timing) => {
        logPerformance('venue-page-initial-availability', timing)
      },
    })

    const availabilityPromise = Promise.all([
      availabilityService.getAvailableSlots(venue.id, dateFrom, dateTo),
      availabilityService.getPublishedThrough(venue.id),
    ]).then(
      ([slots, publishedThrough]) => {
        initialAvailability = slots
        initialPublishedThrough = publishedThrough
      },
      (error) => {
        initialAvailabilityFallback = true
        console.error('Failed to load initial venue availability during SSR:', {
          slug,
          venueId: venue.id,
          dateFrom,
          dateTo,
          error,
        })
      }
    )

    ;[venueAdminConfig] = await Promise.all([
      venueAdminConfigPromise,
      availabilityPromise,
    ])
  }

  const availabilityMs = measureDurationMs(availabilityStartTime)

  logPerformance('venue-page-load', {
    slug,
    found: true,
    venueId: venue.id,
    venueLookupMs,
    initialAvailabilityMs: availabilityMs,
    initialAvailabilityCount: initialAvailability.length,
    initialAvailabilityFallback,
    totalMs: measureDurationMs(pageStartTime),
  })

  const jsonLd = buildVenueSportsActivityJsonLd(venueToSeoMetadata(venue as Venue), slug)

  return (
    <>
      <JsonLd id="venue-jsonld" data={jsonLd} />
      <VenueDesignEditorial
        venue={venue as Venue}
        venueAdminConfig={venueAdminConfig}
        initialAvailability={initialAvailabilityFallback ? undefined : initialAvailability}
        initialPublishedThrough={initialPublishedThrough}
        requestSchedule={requestSchedule}
        faqStyle={getVenueEssentials(venue as Venue) ? 'none' : 'accordion'}
        bottomGallery="strip"
      />
    </>
  )
}
