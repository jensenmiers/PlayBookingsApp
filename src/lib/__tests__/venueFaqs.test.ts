import { buildVenueFaqs } from '@/lib/venueFaqs'
import type { Venue } from '@/types'

const createMockVenue = (overrides: Partial<Venue> = {}): Venue => ({
  id: 'venue-1',
  name: 'Memorial Park',
  description: 'Community court',
  address: '1401 Olympic Blvd',
  city: 'Santa Monica',
  state: 'CA',
  zip_code: '90404',
  owner_id: 'owner-1',
  hourly_rate: 75,
  instant_booking: false,
  insurance_required: false,
  max_advance_booking_days: 30,
  photos: ['https://example.com/photo.jpg'],
  amenities: ['Indoor Court'],
  is_active: true,
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
  ...overrides,
})

describe('buildVenueFaqs', () => {
  it('uses the standard hourly rate even when legacy weekend data is present', () => {
    const venue = createMockVenue() as Venue & { weekend_rate: number }
    venue.weekend_rate = 95

    const costFaq = buildVenueFaqs(venue).find((faq) => faq.q === 'What does it cost?')

    expect(costFaq?.a).toBe('The hourly rate is $75/hr.')
  })

  it('communicates required insurance and certificate-of-insurance expectations', () => {
    const faqs = buildVenueFaqs(createMockVenue({ insurance_required: true }))

    expect(faqs).toContainEqual(expect.objectContaining({
      group: 'Policies',
      q: 'Is insurance required?',
      a: expect.stringMatching(/certificate of insurance/i),
    }))
  })

  it('communicates minimum notice instead of legacy max advance booking copy', () => {
    const faqs = buildVenueFaqs(
      createMockVenue({
        booking_mode: 'request_to_book',
        max_advance_booking_days: 30,
      }),
      {
        min_advance_booking_days: 0,
        min_advance_lead_time_hours: 24,
      }
    )

    expect(faqs).toContainEqual(expect.objectContaining({
      group: 'Booking',
      q: 'How much notice do I need?',
      a: 'Request at least 24 hours ahead. Minimum notice before start time.',
    }))
    expect(faqs).not.toContainEqual(expect.objectContaining({
      a: 'You can book up to 30 days in advance.',
    }))
  })

  it('tells renters at request-only venues when they will get an answer', () => {
    const [reserve] = buildVenueFaqs(createMockVenue({ booking_mode: 'request_to_book' }))

    expect(reserve.a).toBe(
      "Pick a time and send a request. We'll check with the venue and email you an answer within 24 hours."
    )
  })

  it('leaves out what the First Presbyterian page already says in its essentials', () => {
    const questions = buildVenueFaqs(
      createMockVenue({
        id: '4dcff5d1-df04-4081-97dd-2aad958c0c40',
        booking_mode: 'request_to_book',
        insurance_required: true,
      }),
      { min_advance_booking_days: 1 }
    ).map((faq) => faq.q)

    expect(questions).toEqual([
      'How do I reserve this space?',
      'What amenities are included?',
      'What is the cancellation policy?',
    ])
  })
})
