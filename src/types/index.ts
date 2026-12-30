export type BookingStatus = 'pending' | 'confirmed' | 'cancelled' | 'completed'

export type InsuranceStatus = 'pending' | 'approved' | 'rejected' | 'needs_changes'

export type PaymentStatus = 'pending' | 'authorized' | 'paid' | 'refunded' | 'failed'

export type RecurringType = 'none' | 'weekly' | 'monthly'
export type BookingMode = 'instant_slots' | 'approval_slots' | 'request_to_book'
export type SlotActionType = 'instant_book' | 'request_private' | 'info_only_open_gym'
export type SlotPricingUnit = 'hour' | 'person' | 'session'
export type SlotPaymentMethod = 'in_app' | 'on_site'
export type RegularScheduleMode = 'legacy' | 'template'

export interface SlotModalContent {
  title: string
  body: string
  bullet_points?: string[]
  cta_label?: string | null
}

export interface SlotPricing {
  amount_cents: number
  currency: string
  unit: SlotPricingUnit
  payment_method: SlotPaymentMethod
}

export interface User {
  id: string
  email: string
  is_renter: boolean
  is_venue_owner: boolean
  is_admin: boolean
  first_name?: string
  last_name?: string
  phone?: string
  avatar_url?: string
  created_at: string
  updated_at: string
}

export interface Venue {
  id: string
  name: string
  description: string
  venue_type?: string
  address: string
  city: string
  state: string
  zip_code: string
  neighborhood?: string | null
  neighborhood_slug?: string | null
  latitude?: number
  longitude?: number
  owner_id: string
  hourly_rate: number
  instant_booking: boolean
  booking_mode?: BookingMode | null
  insurance_required: boolean
  offers_open_gym?: boolean
  offers_private_rental?: boolean
  drop_in_price?: number | null
  max_advance_booking_days: number
  media?: VenueMedia[]
  photos: string[]
  amenities: string[]
  is_active: boolean
  created_at: string
  updated_at: string
}

export interface VenueMedia {
  id: string
  venue_id: string
  media_type: 'image'
  storage_provider: 'supabase'
  bucket_name: string | null
  object_path: string | null
  public_url: string
  alt_text: string | null
  caption: string | null
  sort_order: number
  is_primary: boolean
  mime_type: string | null
  file_size_bytes: number | null
  width_px: number | null
  height_px: number | null
  migrated_from_legacy_photos: boolean
  created_by: string | null
  created_at: string
  updated_at: string
}

export interface OperatingHourWindow {
  day_of_week: number
  start_time: string
  end_time: string
}

export interface DropInTemplateWindow {
  day_of_week: number
  start_time: string
  end_time: string
}

export interface VenueAdminConfig {
  venue_id: string
  drop_in_enabled: boolean
  drop_in_price: number | null
  regular_schedule_mode: RegularScheduleMode
  min_advance_booking_days: number
  min_advance_lead_time_hours: number
  operating_hours: OperatingHourWindow[]
  request_hint_windows: OperatingHourWindow[]
  blackout_dates: string[]
  holiday_dates: string[]
  policy_cancel: string | null
  policy_refund?: string | null
  policy_reschedule: string | null
  policy_no_show: string | null
  policy_operating_hours_notes?: string | null
  review_cadence_days: number
  last_reviewed_at: string | null
  updated_by: string | null
  created_at: string | null
  updated_at: string | null
}

export interface Availability {
  id: string
  venue_id: string
  date: string
  start_time: string
  end_time: string
  is_available: boolean
  created_at: string
  updated_at: string
}

export type CancellationRefundStatus = 'pending' | 'succeeded' | 'failed'

export interface Booking {
  id: string
  venue_id: string
  renter_id: string
  date: string
  start_time: string
  end_time: string
  status: BookingStatus
  total_amount: number
  insurance_approved: boolean
  insurance_required: boolean
  recurring_type: RecurringType
  recurring_end_date?: string
  notes?: string
  activity?: string | null
  cancellation_refund_status?: CancellationRefundStatus
  created_at: string
  updated_at: string
}

export interface RecurringBooking {
  id: string
  parent_booking_id: string
  venue_id: string
  renter_id: string
  date: string
  start_time: string
  end_time: string
  status: BookingStatus
  total_amount: number
  insurance_approved: boolean
  created_at: string
  updated_at: string
}

export interface InsuranceDocument {
  id: string
  booking_id: string
  renter_id: string
  document_url: string
  policy_number?: string
  coverage_amount?: number
  effective_date: string
  expiration_date: string
  status: InsuranceStatus
  rejection_reason?: string
  reviewed_by?: string
  reviewed_at?: string
  created_at: string
  updated_at: string
}

export interface Payment {
  id: string
  booking_id: string
  renter_id: string
  venue_id: string
  stripe_checkout_session_id?: string | null
  stripe_payment_intent_id?: string
  stripe_setup_intent_id?: string
  stripe_transfer_id?: string
  amount: number
  platform_fee: number
  venue_owner_amount: number
  status: PaymentStatus
  paid_at?: string
  refunded_at?: string
  refund_amount?: number
  created_at: string
  updated_at: string
}

export interface AuditLog {
  id: string
  table_name: string
  record_id: string
  action: 'create' | 'update' | 'delete'
  old_values?: Record<string, unknown>
  new_values?: Record<string, unknown>
  user_id: string
  created_at: string
}

export interface Subscription {
  id: string
  user_id: string
  stripe_subscription_id?: string
  stripe_customer_id?: string
  status: string
  current_period_start: string
  current_period_end: string
  trial_end?: string
  created_at: string
  updated_at: string
}

export interface Message {
  id: string
  sender_id: string
  recipient_id: string
  booking_id?: string
  subject?: string
  content: string
  is_read: boolean
  created_at: string
}

// Extended interfaces for better type safety and business logic
export interface VenueWithOwner extends Venue {
  owner: User
}

export interface AvailabilityWithVenue extends Availability {
  venue: Venue
}

export interface BookingWithDetails extends Booking {
  venue: Venue
  renter: User
  insurance_documents: InsuranceDocument[]
  payments: Payment[]
  recurring_bookings: RecurringBooking[]
}

export interface RecurringBookingWithDetails extends RecurringBooking {
  parent_booking: Booking
  venue: Venue
  renter: User
}

export interface PaymentWithDetails extends Payment {
  booking: Booking
  renter: User
  venue: Venue
}

export interface InsuranceDocumentWithDetails extends InsuranceDocument {
  booking: Booking
  renter: User
  reviewer?: User
}

export interface BookingWithVenue extends Booking {
  venue: {
    id: string
    name: string
    instant_booking: boolean
    booking_mode?: BookingMode | null
    insurance_required: boolean
    media?: VenueMedia[]
    photos: string[]
  } | null
}

// Payment flow response types
export interface BookingWithPaymentInfo extends Booking {
  requiresImmediatePayment?: boolean
  requiresPayment?: boolean
  awaitingOwnerApproval?: boolean
  awaitingInsuranceApproval?: boolean
}

export interface CancellationResult {
  booking: Booking
  refundIssued: boolean
  refundStatus?: CancellationRefundStatus
  refundAmount?: number
  refundId?: string
}

// Form interfaces for creating/updating records
export interface CreateVenueForm {
  name: string
  description: string
  venue_type?: string
  address: string
  city: string
  state: string
  zip_code: string
  latitude?: number
  longitude?: number
  hourly_rate: number
  instant_booking: boolean
  booking_mode?: BookingMode
  insurance_required: boolean
  max_advance_booking_days: number
  photos: string[]
  amenities: string[]
}

export interface CreateBookingForm {
  venue_id: string
  date: string
  start_time: string
  end_time: string
  recurring_type?: RecurringType
  recurring_end_date?: string
  notes?: string
  activity?: string
  phone?: string
}

// Alias for backwards compatibility
export type CreateBookingInput = CreateBookingForm

export interface UpdateBookingForm {
  status?: BookingStatus
  notes?: string
  recurring_type?: RecurringType
  recurring_end_date?: string
}

export interface CreateInsuranceDocumentForm {
  booking_id: string
  document_url: string
  policy_number?: string
  coverage_amount?: number
  effective_date: string
  expiration_date: string
}

export interface UpdateInsuranceDocumentForm {
  status?: InsuranceStatus
  rejection_reason?: string
}

export interface CreatePaymentForm {
  booking_id: string
  amount: number
  platform_fee: number
  venue_owner_amount: number
  stripe_payment_intent_id?: string
}

export interface UpdatePaymentForm {
  status: PaymentStatus
  stripe_transfer_id?: string
  paid_at?: string
  refunded_at?: string
  refund_amount?: number
}

// Search and filter interfaces
export type VenueAccessFilter = 'all' | 'open_gym' | 'private_rental'

export interface VenueSearchFilters {
  city?: string
  state?: string
  min_price?: number
  max_price?: number
  amenities?: string[]
  insurance_required?: boolean
  instant_booking?: boolean
  booking_mode?: BookingMode
  access?: VenueAccessFilter
  date?: string
  start_time?: string
  end_time?: string
}

export interface BookingSearchFilters {
  venue_id?: string
  renter_id?: string
  status?: BookingStatus
  date_from?: string
  date_to?: string
  recurring_type?: RecurringType
}

// Business logic helper types
export interface TimeSlot {
  date: string
  start_time: string
  end_time: string
}

export interface BookingConflict {
  existing_booking_id: string
  existing_date: string
  existing_start_time: string
  existing_end_time: string
  conflict_type: 'time_overlap' | 'availability_unavailable' | 'advance_booking_exceeded'
}

export interface RecurringBookingPattern {
  type: RecurringType
  start_date: string
  end_date: string
  time_slots: TimeSlot[]
}

// API response types
export interface ApiResponse<T> {
  data: T
  success: boolean
  message?: string
  errors?: string[]
}

export interface PaginatedResponse<T> {
  data: T[]
  pagination: {
    page: number
    limit: number
    total: number
    total_pages: number
  }
}

// Error types
export interface DatabaseError {
  code: string
  message: string
  detail?: string
  hint?: string
}

export interface ValidationError {
  field: string
  message: string
  value?: unknown
}

// Utility types for form handling
export type FormField<T> = {
  value: T
  error?: string
  touched: boolean
}

export type FormState<T> = {
  [K in keyof T]: FormField<T[K]>
}

// Business rule constants
export const BUSINESS_RULES = {
  MAX_ADVANCE_BOOKING_DAYS: 180,
  CANCELLATION_NOTICE_HOURS: 48,
  RECURRING_WEEKLY_MAX_MONTHS: 3,
  RECURRING_MONTHLY_MAX_MONTHS: 6,
  MIN_BOOKING_DURATION_HOURS: 1,
  MAX_BOOKING_DURATION_HOURS: 24,
} as const

// Status transition rules
export const BOOKING_STATUS_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['completed', 'cancelled'],
  cancelled: [],
  completed: [],
}

export const INSURANCE_STATUS_TRANSITIONS: Record<InsuranceStatus, InsuranceStatus[]> = {
  pending: ['approved', 'rejected', 'needs_changes'],
  approved: ['rejected', 'needs_changes'],
  rejected: ['pending'],
  needs_changes: ['pending'],
}

export const PAYMENT_STATUS_TRANSITIONS: Record<PaymentStatus, PaymentStatus[]> = {
  pending: ['authorized', 'paid', 'failed'],
  authorized: ['paid', 'failed'],
  paid: ['refunded'],
  refunded: [],
  failed: ['pending'],
}

// Re-export map-related types from the hook for convenience
export type { MapVenue, NextAvailableSlot } from '@/lib/venueDiscovery'
