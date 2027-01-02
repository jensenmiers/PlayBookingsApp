/** @jest-environment node */
import { createClient } from '@supabase/supabase-js'
import { PaymentRepository } from '../paymentRepository'

const mockCreateAdminClient = jest.fn()
jest.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => mockCreateAdminClient() }))
jest.mock('@/lib/supabase/server', () => ({ createClient: jest.fn() }))

type RefundRow = { booking_id: string; stripe_refund_id: string; status: string; failure_alerted_at: null }

/** The real Supabase client over one stored row, so the filters each request actually sends are applied. */
function clientWithRow(row: RefundRow) {
  const fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const matches = [...new URL(String(input)).searchParams].every(([column, filter]) => {
      const value = row[column as keyof RefundRow]
      if (filter.startsWith('eq.')) return value === filter.slice(3)
      if (filter.startsWith('in.(')) return filter.slice(4, -1).split(',').includes(String(value))
      return true
    })
    if (init?.method === 'PATCH') {
      if (matches) Object.assign(row, JSON.parse(String(init.body)))
      return new Response(null, { status: 204 })
    }
    return Response.json(matches ? [row] : [])
  }
  return createClient('http://localhost', 'key', { global: { fetch } })
}

describe('PaymentRepository.updateCancellationRefundStatus', () => {
  it.each([
    ['pending', 'succeeded', 'succeeded'],
    ['succeeded', 'succeeded', 'succeeded'],
    ['pending', 'failed', 'failed'],
    ['succeeded', 'failed', 'failed'],
    ['failed', 'failed', 'failed'],
    ['failed', 'succeeded', 'failed'],
  ] as const)('returns the saved refund when a %s refund is reported as %s', async (stored, reported, expected) => {
    const row = { booking_id: 'booking-1', stripe_refund_id: 're_1', status: stored, failure_alerted_at: null }
    mockCreateAdminClient.mockReturnValue(clientWithRow(row))

    await expect(new PaymentRepository().updateCancellationRefundStatus('booking-1', 're_1', reported))
      .resolves.toMatchObject({ booking_id: 'booking-1', status: expected })
    expect(row.status).toBe(expected)
  })

  it('returns nothing for a refund tracked against another booking', async () => {
    const row = { booking_id: 'booking-2', stripe_refund_id: 're_1', status: 'pending', failure_alerted_at: null }
    mockCreateAdminClient.mockReturnValue(clientWithRow(row))

    await expect(new PaymentRepository().updateCancellationRefundStatus('booking-1', 're_1', 'failed')).resolves.toBeNull()
    expect(row.status).toBe('pending')
  })
})
