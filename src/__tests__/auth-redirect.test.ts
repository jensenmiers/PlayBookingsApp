/**
 * Auth flow helper regression tests
 */

import {
  buildAuthInitiationPath,
  sanitizeReturnTo,
} from '@/lib/auth/oauthFlow'

describe('sanitizeReturnTo', () => {
  describe('redirect flow defaults', () => {
    it('returns /search when returnTo is null', () => {
      expect(sanitizeReturnTo(null)).toBe('/search')
    })

    it('preserves valid returnTo path', () => {
      expect(sanitizeReturnTo('/book/venue/123')).toBe('/book/venue/123')
    })
  })

  describe('open redirect prevention', () => {
    it('rejects double slash (protocol-relative URL)', () => {
      expect(sanitizeReturnTo('//evil.com')).toBe('/search')
    })

    it('rejects HTTP protocol URL', () => {
      expect(sanitizeReturnTo('http://evil.com')).toBe('/search')
    })

    // Browsers read "\" as "/" and drop tabs and newlines, so these all resolve to https://evil.com/
    it.each([
      '/\\evil.com',
      '/\\/evil.com',
      '/\\\\evil.com',
      '/\t/evil.com',
      '/\n/evil.com',
      '/\r/evil.com',
      '/\t\\evil.com',
      '/\r\n\t//evil.com',
    ])('rejects %j, which browsers resolve off-site', (returnTo) => {
      expect(new URL(returnTo, 'https://app.test').origin).toBe('https://evil.com')
      expect(sanitizeReturnTo(returnTo)).toBe('/search')
    })
  })

  describe('edge cases', () => {
    it('accepts path with query params', () => {
      expect(sanitizeReturnTo('/book?venue=123&date=2024-01-01')).toBe(
        '/book?venue=123&date=2024-01-01'
      )
    })

    it('accepts path with hash', () => {
      expect(sanitizeReturnTo('/book#section')).toBe('/book#section')
    })

    it.each([
      '/',
      '/venue/x/request?date=2026-12-30&start=16%3A00&end=18%3A00',
      '/venue/x/request?date=2026-12-30&start=16%3A00&end=18%3A00#details',
      '/search?next=//evil.com',
      '/search?q=a\\b',
    ])('returns same-origin path %j unchanged', (returnTo) => {
      expect(new URL(returnTo, 'https://app.test').origin).toBe('https://app.test')
      expect(sanitizeReturnTo(returnTo)).toBe(returnTo)
    })
  })
})

describe('buildAuthInitiationPath', () => {
  it('builds redirect initiation path without params when not provided', () => {
    expect(buildAuthInitiationPath({})).toBe('/api/auth/redirect-oauth')
  })

  it('builds redirect initiation path with encoded returnTo', () => {
    expect(
      buildAuthInitiationPath({
        returnTo: '/book/venue/123',
      })
    ).toBe('/api/auth/redirect-oauth?returnTo=%2Fbook%2Fvenue%2F123')
  })

  it('includes host intent when present', () => {
    expect(
      buildAuthInitiationPath({
        returnTo: '/dashboard',
        intent: 'host',
      })
    ).toBe('/api/auth/redirect-oauth?returnTo=%2Fdashboard&intent=host')
  })

  it('omits unsupported intents', () => {
    expect(
      buildAuthInitiationPath({
        intent: 'renter',
      })
    ).toBe('/api/auth/redirect-oauth')
  })
})
