export const venue = {
  id: '4dcff5d1-df04-4081-97dd-2aad958c0c40',
  name: 'Fixture Gym', address: '1 Test Way', city: 'Los Angeles', state: 'CA', zip_code: '90028',
  booking_mode: 'request_to_book', hourly_rate: 60, insurance_required: true,
  is_active: true, instant_booking: false, amenities: [], photos: [], max_advance_booking_days: 180,
}
export const renter = {
  id: '11111111-1111-4111-8111-111111111111', email: 'sam@example.invalid',
  first_name: 'Sam', last_name: 'Tester', phone: '2135550100', is_renter: true,
}
export const admin = { id: '22222222-2222-4222-8222-222222222222', email: 'admin@example.invalid' }
export const item = {
  venue, config: { blackout_dates: [], holiday_dates: [], operating_hours: [],
    min_advance_booking_days: 0, min_advance_lead_time_hours: 0, drop_in_price: null, drop_in_enabled: false },
  drop_in_templates: [], regular_booking_templates: [], drop_in_slot_sync: { status: 'synced' },
  regular_slot_sync: { status: 'synced' }, availability_publish: { status: 'ready_for_renters' },
  completeness: { score: 100, missing_fields: [] },
}
