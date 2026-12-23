import { venue, renter } from './fixture'

export const state = {
  user: renter, mail: [], events: [],
  tables: { bookings: [], audit_logs: [], users: [renter], venues: [venue], payments: [], venue_admin_configs: [] },
}
export const requireAuth = () => ({ user: state.user, userId: state.user.id })
export const captureAfterResponse = event => state.events.push(event)
export const stripe = {}
export class Resend {
  emails = { send: async message => {
    state.mail.push(message)
    return { data: { id: 'mail-' + state.mail.length }, error: null }
  } }
}

// Only the PostgREST operations used by the request lifecycle. Return snapshots
// so a later status update cannot rewrite an earlier audit entry.
export function createClient() {
  return { from(table) {
    const rows = state.tables[table]
    if (!rows) throw new Error('Unexpected table ' + table)
    let matches = rows
    let patch
    function result(single) {
      if (patch) matches.forEach(row => Object.assign(row, patch))
      if (single && matches.length > 1) throw new Error('Expected at most one row')
      return { data: structuredClone(single ? matches[0] ?? null : matches), error: null }
    }
    return {
      select() { return this },
      eq(key, value) { matches = matches.filter(row => row[key] === value); return this },
      lt(key, value) { matches = matches.filter(row => row[key] < value); return this },
      gt(key, value) { matches = matches.filter(row => row[key] > value); return this },
      limit(n) { matches = matches.slice(0, n); return this },
      insert(values) {
        const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...values }
        rows.push(row)
        matches = [row]
        return this
      },
      update(values) { patch = values; return this },
      single: () => result(true),
      maybeSingle: () => result(true),
      then(resolve) { resolve(result(false)) },
    }
  } }
}
export const createAdminClient = createClient
