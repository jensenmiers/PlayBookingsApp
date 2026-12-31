import type { Venue } from '@/types'

export interface VenueEssentials {
  entrance: string
  parking: string
  /** Shown once, just before sending. State only what the venue has confirmed in writing. */
  insurance: string[]
}

/** Facts a venue has confirmed that the venues table has no column for, by venue id. */
const VENUE_ESSENTIALS: Record<string, VenueEssentials> = {
  // First Presbyterian Church of Hollywood
  '4dcff5d1-df04-4081-97dd-2aad958c0c40': {
    entrance: 'Enter from Carlos Ave (5951 Carlos Ave).',
    parking: 'Ample on-site parking.',
    insurance: [
      "To meet the venue's insurance requirement, First Presbyterian Church of Hollywood asks to be listed as an additional insured on your policy.",
      'If you need coverage for one day, ask an insurance provider whether a single-event policy can cover your activity and list the church as an additional insured.',
    ],
  },
}

export function getVenueEssentials(venue: Pick<Venue, 'id'>): VenueEssentials | null {
  return VENUE_ESSENTIALS[venue.id] ?? null
}
