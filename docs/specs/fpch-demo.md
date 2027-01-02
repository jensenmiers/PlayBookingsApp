# FPCH demo spec: First Presbyterian listing and booking

Status: v2.1, updated Dec 12, 2026 with Jensen's answers. Owner: Jensen Miers.
Audience: Jensen first. A coding agent second. This doc says what we want and why. Engineering decides how.
Full version with images, bookmarks and the scorecard: https://cursor.com/canvas/store-69340173-1496-4c46-959b-611e68d496cd/09b765a2-4f99-4604-aaf5-f5bffc04e03e

## 1. The point

A better page will not create renters. This spec makes the First Presbyterian page convert the people who reach it. Nobody is reaching it yet (0 real requests as of Dec 12, 2026), so getting real crews to the page is the bigger risk and has its own plan (outreach, section 12).

## 2. Scope

Only the First Presbyterian Church of Hollywood (FPCH) listing and booking demo.

- Venue id: 4dcff5d1-df04-4081-97dd-2aad958c0c40
- Mode: request_to_book. The church confirms by email, offline, through Jensen and Rocco.
- Address: 1760 N Gower St, Hollywood, CA 90028. Renters enter from Carlos Ave (5951 Carlos Ave).
- Ample parking. Rate: $100/hr, fixed for the MVP.
- Pages: /venue/first-presbyterian-church-of-hollywood and /venue/first-presbyterian-church-of-hollywood/request.
- Keep: the two-click path, the court photos, Pickup run as the first use type, deep-linkable date/start/end params, and the words "ample parking" in the venue description.
- Everything else (other venues, homepage beyond one FAQ line, instant booking, payments) is out of scope.

## 3. Problem and first customer

LA basketball pickup crews struggle to find an indoor court with hours that are really open and a booking flow that does not stall. FPCH has the court. We do not yet have a renter.

Decided Dec 12, 2026: the first customer type is the weekly run organizer (pickup crew organizer). Recurring or repeat hours are NOT built in this phase, so this choice shapes copy and outreach, not the build. The ICP is still untested.

## 4. What success means

- Leading metric: real requests per week. Goal accepted Dec 12, 2026: 3 per week by Feb 8, 2027. Jensen calls it a tough target. Baseline: 0 real requests so far. Requests Jensen makes himself do not count.
- Time to answer. Public promise: within 24 hours. Internal goal: 1 to 2 hours, and 4 hours is good. Track the internal goal. Do not publish it until we keep it.
- Request accuracy (proposed, not yet accepted): 9 in 10 requests are times Rocco can say yes to.
- Confirmed bookings: track only, no target. Insurance and Rocco's schedule gate it.

Requests lead because they are the earliest honest signal that someone wants this gym. A request Rocco cannot confirm counts against us.

## 5. Positions and decisions (with dates)

- Request vs instant (Dec 8, updated Dec 12, 2026): FPCH stays request-to-book. Every page says so plainly and promises only what we keep. Today the copy says the church confirms within 24 hours. Once measured answer times support it, copy may say "usually within a few hours, always within 24". Revisit when Rocco offers pre-approved windows.
- Response speed (Dec 12, 2026): the goal is 1 to 2 hours, and 4 is good. Jensen is one person with one venue. CatchCorner may only answer during business hours (unverified; it may apply only to its instant-booking venues). If we really answer fast, including evenings, that is a possible differentiator. Do not claim it in public copy until we keep it.
- Insurance (confirmed in writing): FPCH confirmed that listing the church as an additional insured on the renter's policy meets its insurance requirement. Coordinate insurance manually outside the request flow. Do not specify coverage limits, certificate formats, or verification deadlines unless FPCH confirms them in writing.
  - Show this once before submission: "To meet the venue's insurance requirement, First Presbyterian Church of Hollywood asks to be listed as an additional insured on your policy."
  - In the same block, add: "If you need coverage for one day, ask an insurance provider whether a single-event policy can cover your activity and list the church as an additional insured."
- Manual Rocco loop (Dec 8, updated Dec 12, 2026): stays manual. Jensen forwards every request to Rocco, even when he is unavailable. Each forward uses one fixed format, and answer time is measured. Lead sourcing is out of scope for now.
- Price (Dec 8, updated Dec 12, 2026): $100/hr fixed. No request-count threshold is needed before testing pricing. A weekly slot is the likely first test, ahead of packages. Neither is in this phase.
- Hours accuracy (Dec 8): the venue page shows synced open windows. Rocco's answer outranks the sync. A declined synced window is logged as an accuracy miss.
- Outreach timing (Dec 12, 2026): outreach starts only after Phase 1 is complete, and maybe after Phase 2.
- Second venue: not until FPCH meets its leading metric for several weeks.

## 6. Position against CatchCorner

CatchCorner lists the same gym and has the audience. We do not win by matching features, price or reach. We win on four claims, each a hypothesis until tested:

- Easier flow: two clicks to the request form, and the picker bug fixed.
- More accurate hours: synced open windows shown on the page.
- Faster response: Jensen answers fast, measured from request to answer.
- Direct relationship: Jensen knows Rocco.

## 7. What the renter can do

Each line is an outcome to verify, not an implementation.

- See the open windows on the venue page itself, the same ones search shows. The page never says no availability while windows exist.
- Land on the next open date, not a closed tomorrow.
- Pick a time and get a 1 hour request, with 2 hours one tap away. End time stays after start and inside the window. A 9 AM start becomes 10 AM and $100, not 10 hours and $1,000.
- Copy a short link to the exact date and time and paste it into the group chat. Opening it later restores the choice.
- Recover from small mistakes: a time outside an open window, a stale shared link, or a dropped form shows the nearest real open window and keeps what the renter already entered.
- Know before submitting that this is a request, that the church confirms by email, and that the church must be listed as additional insured.
- Find the address, the Carlos Ave entrance, parking and the rate in one plain block, each stated once.
- See one primary action: Request this time. Copy link and Ask a question are secondary.
- After sending, see what happens next and by when, in words we keep.
- Not see a generic FAQ, repeated warnings, the stale "Usually open" line, or instant-booking language.

Essentials copy: 1760 N Gower St, Hollywood, CA 90028. Enter from Carlos Ave (5951 Carlos Ave). Ample on-site parking. $100/hr.

## 8. Design and product rules

Aim for Linear's website or Apple Notes: simple purpose, architecture, design and implementation. Aesthetics are part of the product. If a screen needs helper text to make sense, fix the layout. Lock tokens (color, spacing, type sizes) before editing UI. Compare against best-in-class references, then delete.

Do not:
- Use Instrument Serif with tight or negative kerning.
- Use italic emphasis, tags, section numbering or code breadcrumbs.
- Use dividers, bordered containers, or multiple shades and opacities of one color.
- Use over-detailed diagrams or decorative animation.
- Use pure black (#000000) for text or backgrounds.
- Use more than three colors.
- Use columns in mobile menus or decorative numbers in the UI.
- Use generic FAQ walls, heavy chips, or the same warning in several places.
- Show an empty or stale availability state when synced open windows exist.
- Use instant-booking language on a request-only venue.
- Use fake urgency, scarcity, countdowns, viewer counts or invented activity. Never.

Do:
- Fix spacing first. If it feels off, it is the spacing.
- Keep paragraphs to two sentences or less.
- Hero: one value-prop heading, a short explanation, a court-in-action visual, one CTA.
- One primary CTA. On long surfaces, a CTA at least every two screens.
- Default a booking to 1 hour, with 2 hours one tap away. End time follows start and stays inside the open window.
- Show synced open windows on the venue page, not only in search.
- Short, shareable, resumable URLs (date, start, end) that paste well into a group chat.
- Interactions feel instant (target 100ms). Three steps or fewer. No product tours.
- Say the entrance, parking and insurance rules once, in plain English.
- On a bounce or abandon, ask why in a simple modal instead of a dead end.

Product rules:
- State whether a venue is request-to-book or instant, and never imply the other.
- Promise only response times we measure and keep.
- State only insurance requirements the venue has confirmed in writing. Present single-event coverage as an option to explore, without promising that a particular policy qualifies.

Note for the repo: the app enforces spacing and color tokens with npm run lint:design-system (see docs/design-system). Where these rules and the enforced lint conflict, the lint wins, and the conflict should be reported.

## 9. Game-design ideas adopted (from Dan Garon's thread)

- Weenies (clear landmarks): the open-hours block and one Request this time button are the landmark. After submit, say what happens next and by when. Phase 1, with after-submit wording in Phase 2.
- Endless forgiveness: no dead ends. Phase 1.
- Sawtooth difficulty: picking a time is easy (next open date, 1 hour default). Explain how to meet the insurance requirement before submission. Renters can request a time without providing proof of coverage. Phases 1 and 2.
- Achievable goals: the request is a short run of small steps, each finishable in seconds. Phase 2.
- Clever social: Copy link for the group chat sends the exact date and time. No viewer counts or fake activity. Phase 1.
- Save havens: if Rocco declines a time, the reply offers the nearest real open windows as links. Phase 3.
- Wow moments: the flow simply working correctly. No surprise discounts, since the rate is $100/hr.
- Parked: humor and mischief, rubberbanding and matchmaking, energy mechanics.

## 10. Serious flaws and risks

- No renters arrive. Distribution is the biggest risk. Response: outreach once Phase 1 is complete (maybe Phase 2).
- One bad confirmation burns Rocco's trust. Rocco's answer always outranks the sync. Measure request accuracy.
- Hours drift, because the sync copies CatchCorner, not the church. Log every miss. Revisit the sync if misses pass 1 in 10.
- Crews without a policy may leave or struggle to confirm a booking. Revisit insurance support if requests or confirmations stall over coverage.
- The manual loop is slow, so a faster-response claim fails. Use one fixed forward template. Automate only after the metric works.
- Wrong customer. The ICP is unproven. Compare segments when outreach starts.
- One venue is a single point of failure. Keep the relationship warm.

## 11. Out of scope

- A second venue, or any venue marketing, before FPCH meets its metric.
- Instant booking, or moving to request-only time slots in the data model.
- Packages, recurring weekly slots, repeat hours, or any price change.
- Automating the Rocco forward or his confirmation.
- Lead sourcing, and outreach before Phase 1 is complete.
- Booking tools for athletic directors planning months ahead.
- Paid ads and an Instagram or brand push.
- Redesigning the homepage or other venue pages beyond the one instant-booking FAQ line.

## 12. Outreach (not a coding task)

A test of the hardest question: will real crews request this gym when we reach out? Starts only after Phase 1 is complete, and maybe after Phase 2. First segment: weekly run organizers, about 20 contacts. Nothing is sent without Jensen's approval of the wording. Lead sourcing is out of scope for now.

## 13. Phases

- Phase 0, measure and write down the rules. Done looks like: the leading metric is chosen (3 real requests per week), current real requests are counted (0 as of Dec 12, 2026), the design and product rules are in the repo, and the request-forward template exists.
- Phase 1, see it and pick it. Done looks like: the venue page shows the synced open windows, defaults to the next open date, and a 9 AM start gives a 1 hour, $100 request. Includes the copy-link and no-dead-end behavior.
- Phase 2, trust it. Done looks like: the request-only promise is honest everywhere, response-time copy promises only what we keep, and the Carlos Ave entrance and parking show in one essentials block. Show the insurance requirement and single-event option together once before submission. No insurance upload or acknowledgment checkbox is required. The homepage FAQ no longer promises instant booking.
- Phase 3, learn and strip down. Optional, and after outreach starts. Done looks like: a quiet "Tell us why" modal on abandon, and the extra borders, chips and generic FAQ are gone.

Outreach starts after Phase 1 is complete, and maybe after Phase 2.
