import { test, expect } from '@playwright/test'
import { unlinkSync } from 'node:fs'
import { buildSync } from 'esbuild'
import { admin, item, renter, venue } from './fixture'

test.use({
  launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  timezoneId: 'America/Los_Angeles', serviceWorkers: 'block',
})

const origin = 'https://fixture.invalid'
const aliases = (file, names) => Object.fromEntries(names.map(name => [name, './tests/phase0/' + file]))
let script
test.beforeAll(() => {
  script = buildSync({
    entryPoints: ['tests/phase0/browser.jsx'], bundle: true, write: false,
    define: { 'process.env': '{}' },
    alias: aliases('session.js', [
      '@/hooks/useCurrentUser', '@/contexts/AuthModalContext', '@/lib/auth/useAuthResume',
      'next/navigation', 'posthog-js/react', '@/lib/supabase/client',
    ]),
  }).outputFiles[0].text
})

async function mount(page, info) {
  const outfile = info.outputPath('routes.cjs')
  buildSync({
    entryPoints: ['tests/phase0/routes.js'], bundle: true, platform: 'node', packages: 'external', outfile,
    alias: {
      '@': './src',
      ...aliases('backend.js', [
        '@/lib/supabase/server', '@/lib/supabase/admin', '@/middleware/authMiddleware',
        '@/lib/analytics/captureAfterResponse', '@/lib/stripe', 'resend',
      ]),
    },
    define: { 'process.env': JSON.stringify({
      SUPER_ADMIN_EMAILS: admin.email, RESEND_API_KEY: 'fixture', BOOKING_EMAIL_BCC: admin.email,
      BOOKING_EMAIL_FROM: admin.email, BOOKING_EMAIL_REPLY_TO: admin.email, NEXT_PUBLIC_APP_URL: origin,
    }) },
  })
  const api = require(outfile)
  unlinkSync(outfile)
  const { state } = api
  const { bookings } = state.tables
  await page.exposeFunction('recordEvent', (event, properties) => state.events.push({ event, properties }))
  page.on('pageerror', error => { throw error })
  await page.route('**/*', async route => {
    const request = route.request()
    const url = new URL(request.url())
    const path = url.pathname
    if (url.origin !== origin) return route.abort()
    if (request.isNavigationRequest()) {
      return route.fulfill({ contentType: 'text/html', body: '<div id="root"></div><script src="/app.js"></script>' })
    }
    if (path === '/app.js') return route.fulfill({ contentType: 'application/javascript', body: script })
    const base = '/api/admin/venues/' + venue.id
    if (path === '/api/admin/venues') return route.fulfill({ json: { success: true, data: [item] } })
    if (path === base + '/bookings') {
      return route.fulfill({ json: { success: true, data: bookings.map(b => ({ ...b, renter })) } })
    }
    const bookingId = bookings[0]?.id
    const handler = {
      '/api/bookings': api.submit,
      [base + '/bookings/' + bookingId + '/confirm-request']: api.confirm,
      [base + '/bookings/' + bookingId + '/decline-request']: api.decline,
    }[path]
    if (!handler || request.method() !== 'POST') return route.fulfill({ status: 404, json: {} })
    const response = await handler(new Request(url, { method: 'POST', body: request.postData() }), {
      params: Promise.resolve({ id: venue.id, bookingId }),
    })
    return route.fulfill({ status: response.status, json: await response.json() })
  })
  return state
}

for (const decision of ['time_unavailable', 'other', 'confirm']) {
  test('request through ' + decision, async ({ page }, info) => {
    const mobile = decision === 'other'
    await page.setViewportSize({ width: mobile ? 390 : 1280, height: 844 })
    const state = await mount(page, info)
    const { mail, events, tables: { bookings, audit_logs: audit } } = state
    const button = name => page.getByRole('button', { name, exact: true })
    await page.goto(origin + '/venue/gym')
    const date = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10)
    await page.locator('#request-date').fill(date)
    await button('Request a time').click()
    if (mobile) await expect(page.getByRole('dialog')).toBeVisible()
    else await expect(page).toHaveURL(/gym\/request\?/)
    await button('Send request').click()
    await expect(page.getByText('Choose what you are planning')).toBeVisible()
    expect(bookings).toHaveLength(0)
    await page.locator('#request-activity').selectOption('Pickup run')
    await page.locator('textarea').fill('Ten players')
    await button('Send request').click()
    await expect(page.getByText(/Request sent\. You're not booked yet/)).toBeVisible()
    expect(bookings).toHaveLength(1)
    expect(bookings[0]).toMatchObject({ status: 'pending', total_amount: 60, date })
    expect(events).toContainEqual({
      event: 'booking_request_submitted',
      properties: { venue_id: venue.id, duration_hours: 1, estimated_total: 60, activity: 'Pickup run' },
    })
    expect(audit[0]).toMatchObject({ action: 'create', record_id: bookings[0].id, user_id: renter.id })
    expect(mail).toHaveLength(2)
    expect(mail[0]).toMatchObject({ to: [admin.email], subject: expect.stringMatching(/^ACTION NEEDED:/) })
    expect(mail[1]).toMatchObject({ to: [renter.email], subject: expect.stringMatching(/^Request received:/) })
    expect(mail[1].text).not.toContain('FORWARD TO THE CHURCH')
    const formatted = new Date(date + 'T12:00Z').toLocaleDateString('en-US', { dateStyle: 'full', timeZone: 'UTC' })
    expect(mail[0].text).toContain([
      '--- FORWARD TO THE CHURCH ---', 'Name:       Sam', 'Date:       ' + formatted,
      'Time:       6:00 PM–7:00 PM PT', 'Hours:      1', 'Activity:   Pickup run',
      'Message:    Ten players', "Insurance:  Fixture Gym must be listed as an additional insured on the renter's policy.",
      '--- END ---',
    ].join('\n'))
    const decline = body => page.evaluate(async ({ path, body }) => {
      const result = await fetch(path, { method: 'POST', body: JSON.stringify(body) })
      return result.status
    }, { path: `/api/admin/venues/${venue.id}/bookings/${bookings[0].id}/decline-request`, body })
    if (decision === 'time_unavailable') {
      expect(await decline({ category: 'other' })).toBe(403)
      state.user = admin
      expect(await decline({ category: 'unknown' })).toBe(400)
      expect(await decline({ reason: 'x'.repeat(501) })).toBe(400)
      expect(await decline({ cancelConfirmed: true })).toBe(409)
      expect(bookings[0].status).toBe('pending')
      expect(audit).toHaveLength(1)
      expect(mail).toHaveLength(2)
      expect(events.filter(e => e.event === 'booking_request_declined')).toHaveLength(0)
    }
    state.user = admin
    bookings[0].created_at = new Date(Date.now() - 73 * 60000).toISOString()
    await page.goto(origin + '/super-admin')
    await page.getByRole('tab', { name: 'Bookings' }).click()
    const confirming = decision === 'confirm'
    await button(confirming ? 'Confirm' : 'Decline').click()
    if (!confirming) {
      await expect(button('Send decline')).toBeDisabled()
      await page.getByLabel(/Why are you declining/).selectOption(decision)
      await page.getByLabel(/Reason for the renter/).fill('  Try Friday  ')
      await button('Send decline').click()
    }
    const message = confirming ? 'Request confirmed' : 'Request declined'
    await expect(page.getByText(message, { exact: true })).toBeVisible()
    expect(mail).toHaveLength(3)
    expect(audit[1]).toMatchObject({ action: 'update', table_name: 'bookings', user_id: admin.id,
      record_id: bookings[0].id, old_values: { status: 'pending' } })
    expect(audit[1].new_values).toMatchObject({
      request_decision: confirming ? 'confirmed' : 'declined', answer_minutes: 73,
      ...(!confirming && { decline_category: decision, decline_reason: 'Try Friday' }),
    })
    expect(events.at(-1)).toMatchObject({
      distinctId: admin.id, event: confirming ? 'booking_request_confirmed' : 'booking_request_declined',
      properties: { booking_id: bookings[0].id, answer_minutes: 73,
        ...(!confirming && { decline_category: decision, was_confirmed: false }) },
    })
    expect(mail[2].to).toEqual([renter.email])
    if (!confirming) {
      expect(mail[2].text).toContain('Note from the venue: Try Friday')
      expect(mail[2].subject + mail[2].text).not.toMatch(/time_unavailable|\bother\b|Something else|church can't do this time/i)
      expect(bookings[0].status).toBe('cancelled')
      return
    }
    expect(bookings[0].status).toBe('confirmed')
    expect(mail[2].subject).toMatch(/confirmed/i)
    expect(await decline({ category: 'other' })).toBe(409)
    expect(mail).toHaveLength(3)
    expect(audit).toHaveLength(2)
    await button('Cancel booking').click()
    await expect(page.getByLabel(/Why are you declining/)).toHaveCount(0)
    await button('Send cancellation').click()
    await expect(page.getByText('Booking cancelled', { exact: true })).toBeVisible()
    expect(mail).toHaveLength(4)
    expect(bookings[0].status).toBe('cancelled')
    expect(mail[3].subject).toMatch(/^Booking cancelled:/)
    expect(audit[2].new_values.request_decision).toBe('cancelled_by_venue')
    expect(audit[2].new_values).not.toHaveProperty('answer_minutes')
    expect(audit[2].new_values).not.toHaveProperty('decline_category')
    expect(events.at(-1)).toMatchObject({ event: 'booking_request_declined',
      properties: { was_confirmed: true, answer_minutes: null, decline_category: undefined } })
  })
}
