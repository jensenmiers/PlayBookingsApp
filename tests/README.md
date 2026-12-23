# Booking tests

## Local and CI checks

Use Node 24 from the repository root. A fresh Linux CI runner can run these steps
without app credentials, an app server or a hosted database.

```sh
npm ci
npx playwright install --with-deps chromium
npm test -- --runInBand
npm run test:phase0
npm run lint
npm run lint:design-system
```

With system Chromium already installed, skip the browser installation and use
`CHROMIUM_PATH=/usr/bin/chromium npm run test:phase0`. Jest excludes this directory.
Run the report alone with `npm run test:phase0 -- -g weekly`.

## Phase 0 coverage and limits

- Playwright drives the real venue panel, phone sheet or desktop form, and Super Admin
  Bookings tab. The browser uses a synthetic origin. Playwright routes POSTs into
  the app's actual handlers, validation, services, repository and email templates.
  Each case gets fresh in-memory rows, fixed identities, simulated admin GET feeds,
  captured Resend payloads and captured analytics. Browser requests outside the
  fixture origin are blocked. No church message is sent.
- The weekly test executes the SQL from `docs/operations/request-metrics.md` with
  a fixed clock against a separate in-memory PostgreSQL database (PGlite).
- These are browser integration and SQL tests. They bypass Next.js routing, global
  styles, OAuth, Supabase policies and live vendors. They cannot verify production
  deployment, inbox delivery, a human forwarding the block or an actual reply.
  Review the free-text Message line for contact details before forwarding.

## Auth Redirect Regression Tests

This directory contains regression tests for the authentication redirect flow changes.

## Test Files

### `auth-redirect-regression.md`
Manual test checklist with 10 test cases covering:
- Default redirect to `/book`
- `returnTo` parameter preservation
- Navigation home link behavior
- AuthRequiredDialog functionality
- Security (open redirect prevention)
- Success message updates
- Role-based behavior (venue owners)
- First-time vs returning users

**Usage**: Follow the test cases step-by-step and mark results in the checklist.

### `src/__tests__/auth-redirect.test.ts`
Automated test suite that validates the redirect logic programmatically.

**Usage**: Run with `npm test -- src/__tests__/auth-redirect.test.ts`

## Running the Tests

### Automated Tests
```bash
npm test -- src/__tests__/auth-redirect.test.ts
```

This will run automated tests covering:
- Default redirect behavior
- Valid returnTo handling
- Open redirect prevention (security)
- URL construction logic
- Edge cases (query params, hashes, etc.)

### Manual Tests
1. Open `auth-redirect-regression.md`
2. Follow each test case step-by-step
3. Mark results in the checklist
4. Document any issues in the "Test Execution Log"

## What These Tests Verify

✅ **Default Redirect**: Users redirect to `/book` instead of `/dashboard`  
✅ **returnTo Preservation**: Original destination is preserved through OAuth flow  
✅ **Security**: Malicious redirects are prevented  
✅ **Navigation**: Home link points to `/book` for logged-in users  
✅ **AuthRequiredDialog**: Auto-captures current path or uses explicit returnTo  

## Test Coverage

- **Callback Page**: Redirect logic and returnTo validation
- **Login Page**: returnTo parameter forwarding
- **Register Page**: returnTo parameter forwarding  
- **Navigation Component**: Home link behavior
- **AuthRequiredDialog**: returnTo prop and auto-capture

## Notes

- Manual tests require a running application with Supabase configured
- Automated tests validate logic only (no actual OAuth flow)
- Both test suites should be run before deploying changes

