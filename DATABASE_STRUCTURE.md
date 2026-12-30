# Database Structure

This file is a high-level map of the production data model used by Play Bookings.
It is intentionally not a column-by-column reference.

## Known Gaps

- Last verified: 2026-12-17 (America/Los_Angeles)
- Verification sources:
  - Live table, column, trigger and migration-history checks with read-only Supabase queries
  - SQL migrations in `supabase/migrations`
  - Runtime usage in `src/services`, `src/app/api`, and `src/types`
- Gap: column-level, trigger, and function introspection is limited because helper RPCs (`get_table_structure`, `get_all_triggers`, `get_all_functions`) are not installed in the current Supabase project.
- Migration history: every repo migration is recorded in production's `supabase_migrations.schema_migrations`. Versions of migrations applied through the Supabase MCP/dashboard are apply-time timestamps, so they don't always match repo filenames. Version `20260721000100` (repo file `include_open_gym_in_next_available`) is recorded under the name `add_venue_access_capability_flags`.
- Gap: this document describes architecture and ownership boundaries, not every constraint/index/default.
- Gap (accepted 2026-12-23): request-to-book venues do not treat `external_availability_blocks` or `recurring_bookings` as busy time.
  - The venue and request pages (`src/services/requestWindowService.ts`) subtract only confirmed `bookings` from the synced windows, so a time blocked by a connected calendar or a recurring booking still shows as open.
  - Nothing later catches it. Request creation skips conflict checks for these venues, and confirming a request (`src/services/bookingRequestService.ts`) checks only for overlapping confirmed `bookings`.
  - `get_regular_available_slot_instances` (search) ignores both for request-to-book venues too, by the owner's decision, so it matches the page. Instant and approval venues still apply both.
  - Why it is fine for now: First Presbyterian Church of Hollywood is the only active request-to-book venue. It has no rows in either table, and its admins do not manage their own hours in the app.
  - Revisit before a request-to-book venue connects a calendar, gets recurring bookings, or lets its admins set their own hours. Then change the pages, search and the confirm check together.

## Automated Snapshot (Generated)

<!-- AUTO-SNAPSHOT:DB:START -->
- Generated at: 2026-12-27 (America/Los_Angeles)
- Latest migration in repo: `20261223000100_match_request_to_book_search_to_page.sql` (66 total)
- Distinct tables referenced in app code via `.from()`: 22
- App tables referenced in app code: `audit_logs`, `auth_oauth_states`, `availability`, `bookings`, `drop_in_template_sync_queue`, `external_availability_blocks`, `payments`, `recurring_bookings`, `regular_template_sync_queue`, `slot_instance_pricing`, `slot_instances`, `slot_interactions`, `slot_modal_content`, `slot_templates`, `users`, `venue_admin_configs`, `venue_availability_publish_states`, `venue_calendar_integrations`, `venue_calendar_oauth_states`, `venue_calendar_tokens`, `venue_media`, `venues`
- Live key-table check: 19/19 tables available
<!-- AUTO-SNAPSHOT:DB:END -->

## Current Model (By Domain)

### Identity and Access

- `users`: application profile and capability flags (`is_renter`, `is_venue_owner`, `is_admin`).
- RLS is used broadly; admin write paths are explicitly policy-gated.
- A `users` trigger prevents `anon` and `authenticated` requests from setting `is_admin` or `is_venue_owner` on insert or changing them on update; privileged database roles and security-definer functions can manage these flags.

### Core Marketplace

- `venues`: rentable facility records (location, pricing, listing metadata, booking mode flags).
- `availability`: retained legacy table for rollback/audit only (runtime booking/discovery no longer depends on it).
- `bookings`: primary booking records, including nullable Resend acceptance tracking in `confirmation_email_sent_at` and `confirmation_email_resend_id`. Existing confirmed bookings are not backfilled.
- A `bookings` trigger limits `anon` and `authenticated` requests from non-admins: new bookings must be `pending` and priced at `venues.hourly_rate` times duration, renters can only cancel or edit notes and recurrence, and venue owners cannot move a booking to another venue or renter. The service role is not affected.
- `recurring_bookings`: expanded recurring instances linked to a parent booking.

### Slot Engine (Template-Based Scheduling)

- `slot_templates`: reusable weekly slot definitions by action type.
- `slot_instances`: materialized date-specific slots generated from templates.
- `slot_modal_content`: venue/action-specific content for informational slot UX.
- `slot_interactions`: analytics/event log for slot and modal interactions.

### Slot Pricing

- `venues.hourly_rate`: single standard hourly rate for private rentals on every day.
- `pricing_rules`: offering-specific pricing definitions restricted to informational open-gym sessions.
- `slot_instance_pricing`: per-instance open-gym pricing snapshots written during slot materialization.

### Venue Policy and Operations

- `venue_admin_configs`: per-venue policy source of truth (drop-in config, minimum advance policy, operating windows, blackout/holiday dates, insurance requirements, review cadence, and policy text).
- `drop_in_template_sync_queue`: async queue for regenerating drop-in-driven slot instances.
- `regular_template_sync_queue`: async queue for regenerating regular template-driven slot instances.
- `external_availability_blocks`: external calendar/admin blocking overlay used to hide and reject overlapping slots.
- `venue_calendar_oauth_states`: short-lived OAuth handoff state linking the fixed Google callback back to a venue/admin pair.

### Payments, Compliance, and Supporting Data

- `payments`: booking payment lifecycle (including deferred authorization/setup-intent flows). The nullable, unique `stripe_checkout_session_id` links the active Checkout session to its payment until Stripe assigns an intent. Other payment flows clear the session ID. Repeated Checkout requests reuse an open session. Early refunds can bind its intent using Stripe’s session lookup.
- `confirm_current_paid_booking` locks the matching paid payment row before confirming a pending booking. The service role calls it from signed payment webhooks and deferred captures.
- `booking_cancellation_refunds` tracks the Stripe refund ID and settlement status separately from a cancelled booking. Only the service role can access these records. The booking API exposes the status after authorizing booking access.
- `insurance_documents`: booking-linked insurance verification artifacts.
- `subscriptions`: user subscription billing metadata.
- `messages`: user-to-user communication records.
- `audit_logs`: append-only admin/service change history.

## Latest Schema Decisions (What Changed Recently)

1. Policy control moved to `venue_admin_configs`:
   - Minimum advance controls are now `min_advance_booking_days` + `min_advance_lead_time_hours`.
   - Minimum advance days are exact elapsed 24-hour periods, not date-only gates.
   - Same-day cutoff was removed.
   - Policy evaluation is anchored to `America/Los_Angeles`.
2. Regular schedule source is now template-driven platform-wide:
   - Runtime regular availability/discovery reads `slot_instances` (`instant_book`, `request_private`).
   - `regular_schedule_mode` is effectively `template` in runtime behavior.
3. Slot generation is hybrid real-time + async:
   - Admin edits trigger inline refresh for ~30 days via `refresh_slot_instances_from_templates`.
   - Admin edits also enqueue zero-delay long-horizon refresh (`enqueue_drop_in_template_sync`, `enqueue_regular_template_sync`) for 180-day coverage.
   - Long-horizon queue draining is handled by the Supabase cron job `availability_backfill_worker_every_5_minutes`.
4. Slot pricing is normalized and snapshotted:
   - Private rentals always display and charge `venues.hourly_rate`, regardless of day or slot.
   - Informational open-gym templates can reference `pricing_rules`.
   - Generated open-gym instances receive `slot_instance_pricing` snapshots for runtime reads.
5. `venues.max_advance_booking_days` remains present for legacy compatibility, but policy enforcement now prioritizes admin config minimum-advance controls.
6. External calendar blocking baseline is now present:
   - `external_availability_blocks` overlays slot reads and booking-create conflict checks.
   - This is connector-ready for future Google Calendar sync without changing slot template ownership.
7. Insurance policy controls were simplified:
   - `venues.insurance_required` is now the only venue-level insurance gate.
   - `venue_admin_configs.insurance_requires_manual_approval` and `venue_admin_configs.insurance_document_types` were removed.
8. Next-available discovery combines canonical rentals with future open-gym sessions:
   - `get_regular_available_slot_instances` is the canonical regular eligibility function used by both venue availability regular reads and next-available discovery.
   - For request-to-book venues it returns the same windows as the venue page: synced slots minus confirmed bookings, inside operating hours, trimmed to the notice cutoff. Pending requests and open-gym sessions do not hide a window. One slot can come back as several windows, so `slot_id` is not unique there. Change it together with `src/services/requestWindowService.ts` and `getRequestableWindows`; `scripts/__tests__/request-to-book-search-windows.test.ts` checks that they agree.
   - `get_venues_with_next_available` unions that regular eligibility core with active `info_only_open_gym` instances for venues with drop-in enabled.
   - Its `p_access_filter` argument scopes candidate selection before choosing the earliest slot: `all` considers both slot types, `open_gym` considers open-gym sessions, and `private_rental` considers regular rental slots.
   - Open-gym discovery excludes past starts, blackout/holiday dates, and external availability blocks, but does not apply rental minimum-notice policy.
   - Search, map, `/venues`, and home featured surfaces receive the selected slot action type and normalized per-instance pricing.
9. Google Calendar OAuth callbacks are now fixed-path:
   - Venue-specific callback URLs were removed.
   - Short-lived `venue_calendar_oauth_states` records now map the static callback back to the initiating venue/admin.
10. Request-to-book venue mode is explicit:
   - `venues.booking_mode` distinguishes `instant_slots`, `approval_slots`, and `request_to_book`.
   - Request-to-book venues can accept precise pending booking requests without published slot inventory.
   - `venues.instant_booking` remains present for legacy compatibility while runtime behavior moves toward `booking_mode`.
11. Open Gym vs Private Rental discovery capabilities:
   - `venues.offers_open_gym`, `venues.offers_private_rental`, and denormalized `venues.drop_in_price` power All / Open Gym / Private Rentals filters on `/venues` and `/search`.
   - Hybrid venues match both Open Gym and Private Rentals segments.
   - `offers_open_gym` / `drop_in_price` sync from `venue_admin_configs.drop_in_enabled` / `drop_in_price` on admin save.
   - Slot `action_type = info_only_open_gym` remains per-slot UX (info modal, no in-app booking), not a venue category.

## Operational Notes

- `20261223000100_match_request_to_book_search_to_page.sql` is applied in production (recorded as version `20261223230426`). To undo it, run `get_regular_available_slot_instances` from `20260514000100_exact_minimum_advance_policy.sql` again.

- `20261218043647_confirm_current_paid_booking.sql` is applied in production. Only the service role can execute the function; `anon` and `authenticated` cannot.

- `20261218000100_bind_payment_checkout_session.sql` is applied in production. Drain or reconcile open legacy Checkout sessions before cutover. A session created before this column existed cannot be matched safely by booking ID alone when its payment intent is still unknown.

- `slot_instances` is generated output, not canonical authoring input.
- Canonical schedule intent lives in:
  - `slot_templates` + `venue_admin_configs`.
- Canonical regular slot eligibility is computed by SQL function:
  - `get_regular_available_slot_instances`.
- Canonical next-available discovery is computed by `get_venues_with_next_available`, which selects each venue's earliest eligible slot within the requested access segment and sorts available venues chronologically.
- `availability` remains physically present for rollback/audit and legacy tooling, but is deprecated from runtime booking/discovery.
- Queue processing currently depends on scripts:
  - `scripts/process-drop-in-template-sync-queue.ts`
  - `scripts/process-regular-template-sync-queue.ts`
- Production long-horizon queue processing source of truth:
  - Supabase cron job `availability_backfill_worker_every_5_minutes` running every 5 minutes.
  - The scripts above are fallback/manual runners, not the primary production scheduler.

## When To Update This File

Update this document only when one of these changes:

- A new column is added to a table or the table's schema changes.
- A new table/domain is introduced or retired.
- Source-of-truth ownership shifts between tables.
- A policy model changes (for example, booking eligibility rules).
- A core async data flow changes (enqueue/process/materialize pattern).
