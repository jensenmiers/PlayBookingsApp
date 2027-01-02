/**
 * Payment repository for data access
 */

import { createAdminClient } from '@/lib/supabase/admin'
import { createClient } from '@/lib/supabase/server'
import type { CancellationRefundStatus, Payment, PaymentStatus } from '@/types'

interface CancellationRefundRecord {
  booking_id: string
  status: CancellationRefundStatus
  failure_alerted_at: string | null
}

export interface CreatePaymentData {
  booking_id: string
  renter_id: string
  venue_id: string
  amount: number
  platform_fee: number
  venue_owner_amount: number
  stripe_checkout_session_id?: string | null
  stripe_payment_intent_id?: string | null
  stripe_setup_intent_id?: string
  status?: PaymentStatus
}

export interface UpdatePaymentData {
  stripe_checkout_session_id?: string | null
  stripe_payment_intent_id?: string | null
  stripe_setup_intent_id?: string
  stripe_transfer_id?: string
  status?: PaymentStatus
  paid_at?: string
  refunded_at?: string | null
  refund_amount?: number | null
}

export class PaymentRepository {
  /**
   * Create a new payment record
   */
  async create(data: CreatePaymentData): Promise<Payment> {
    const supabase = await createClient()
    const { data: payment, error } = await supabase
      .from('payments')
      .insert({
        ...data,
        status: data.status || 'pending',
      })
      .select()
      .single()

    if (error) {
      throw new Error(`Failed to create payment: ${error.message}`)
    }

    return payment as Payment
  }

  /**
   * Find payment by ID
   */
  async findById(id: string): Promise<Payment | null> {
    const supabase = await createClient()
    const { data, error } = await supabase
      .from('payments')
      .select('*')
      .eq('id', id)
      .single()

    if (error) {
      if (error.code === 'PGRST116') {
        return null // Not found
      }
      throw new Error(`Failed to fetch payment: ${error.message}`)
    }

    return data as Payment
  }

  /**
   * Find payment by booking ID
   */
  async findByBookingId(bookingId: string): Promise<Payment | null> {
    const supabase = await createClient()
    const { data, error } = await supabase
      .from('payments')
      .select('*')
      .eq('booking_id', bookingId)
      .maybeSingle()

    if (error) {
      throw new Error(`Failed to fetch payment: ${error.message}`)
    }

    return data as Payment
  }

  // Signed Stripe webhooks have no user session.
  private async findWebhookPayment(
    column: 'stripe_payment_intent_id' | 'stripe_checkout_session_id',
    value: string
  ): Promise<Payment | null> {
    const { data, error } = await createAdminClient()
      .from('payments')
      .select('*')
      .eq(column, value)
      .maybeSingle()

    if (error) throw new Error(`Failed to fetch payment: ${error.message}`)
    return data as Payment | null
  }

  findByStripePaymentIntentId(paymentIntentId: string) {
    return this.findWebhookPayment('stripe_payment_intent_id', paymentIntentId)
  }

  findByCheckoutSessionId(sessionId: string) {
    return this.findWebhookPayment('stripe_checkout_session_id', sessionId)
  }

  async markPaidIfCurrent(expected: Payment, intentId: string): Promise<Payment | null> {
    return this.updateIfCurrent(expected, {
      status: 'paid', paid_at: new Date().toISOString(), stripe_payment_intent_id: intentId,
    })
  }

  async updateIfCurrent(expected: Payment, changes: UpdatePaymentData): Promise<Payment | null> {
    const query = createAdminClient()
      .from('payments')
      .update(changes)
      .eq('id', expected.id)
      .eq('status', expected.status)

    // An unassigned intent can be replaced by another unassigned Checkout session.
    for (const column of ['stripe_payment_intent_id', 'stripe_checkout_session_id'] as const) {
      const value = expected[column]
      if (value == null) query.is(column, null)
      else query.eq(column, value)
    }

    const { data, error } = await query.select('*').maybeSingle()
    if (error) throw new Error(`Failed to update current payment: ${error.message}`)
    return data as Payment | null
  }

  /**
   * Find payment by Stripe setup intent ID (for card-on-file authorization)
   */
  async findByStripeSetupIntentId(setupIntentId: string): Promise<Payment | null> {
    const supabase = await createClient()
    const { data, error } = await supabase
      .from('payments')
      .select('*')
      .eq('stripe_setup_intent_id', setupIntentId)
      .single()

    if (error) {
      if (error.code === 'PGRST116') {
        return null // Not found
      }
      throw new Error(`Failed to fetch payment: ${error.message}`)
    }

    return data as Payment
  }

  async recordRefundTotal(paymentIntentId: string, total: number, sessionId?: string): Promise<boolean> {
    // An early refund may be the first event to link Checkout to its intent.
    const query = createAdminClient()
      .from('payments')
      .update({
        status: 'refunded', refunded_at: new Date().toISOString(), refund_amount: total,
        stripe_payment_intent_id: paymentIntentId,
      }, { count: 'exact' })
      .or(`refund_amount.is.null,refund_amount.lt.${total}`)

    if (sessionId) {
      query.eq('stripe_checkout_session_id', sessionId).is('stripe_payment_intent_id', null)
    } else {
      query.eq('stripe_payment_intent_id', paymentIntentId)
    }
    const { error, count } = await query
    if (error) throw new Error(`Failed to record refund: ${error.message}`)
    if (count === 1) return true

    // Success can bind the intent before the session-scoped update acquires the row lock.
    if (sessionId) return this.recordRefundTotal(paymentIntentId, total)

    // A duplicate or older total is safe to acknowledge. A missing binding is not.
    const payment = await this.findByStripePaymentIntentId(paymentIntentId)
    return payment?.status === 'refunded' && payment.refund_amount != null && payment.refund_amount >= total
  }

  async trackCancellationRefund(
    bookingId: string,
    refundId: string,
    status: CancellationRefundStatus,
    amountCents: number,
  ): Promise<void> {
    const { error } = await createAdminClient().from('booking_cancellation_refunds')
      .upsert({ booking_id: bookingId, stripe_refund_id: refundId, status, amount_cents: amountCents }, {
        onConflict: 'stripe_refund_id',
        ignoreDuplicates: true,
      })
    if (error) throw new Error(`Failed to track cancellation refund: ${error.message}`)
  }

  async getCancellationRefund(bookingId: string): Promise<{
    stripe_refund_id: string
    amount_cents: number
    status: CancellationRefundStatus
  } | null> {
    const { data, error } = await createAdminClient().from('booking_cancellation_refunds')
      .select('stripe_refund_id, amount_cents, status').eq('booking_id', bookingId).maybeSingle()
    if (error) throw new Error(`Failed to load cancellation refund: ${error.message}`)
    return data
  }

  async updateCancellationRefundStatus(
    bookingId: string,
    refundId: string,
    status: 'succeeded' | 'failed',
  ): Promise<CancellationRefundRecord | null> {
    // Start each query with from(): a reused one would carry the update's filters into the read.
    const admin = createAdminClient()
    const { error } = await admin.from('booking_cancellation_refunds')
      .update({ status }).eq('stripe_refund_id', refundId).eq('booking_id', bookingId)
      .in('status', status === 'failed' ? ['pending', 'succeeded'] : ['pending'])
    if (error) throw new Error(`Failed to update cancellation refund: ${error.message}`)
    const result = await admin.from('booking_cancellation_refunds').select('booking_id, status, failure_alerted_at')
      .eq('stripe_refund_id', refundId).eq('booking_id', bookingId).maybeSingle()
    if (result.error) throw new Error(`Failed to load cancellation refund: ${result.error.message}`)
    return result.data
  }

  async markCancellationRefundAlerted(refundId: string): Promise<void> {
    const { error } = await createAdminClient().from('booking_cancellation_refunds')
      .update({ failure_alerted_at: new Date().toISOString() })
      .eq('stripe_refund_id', refundId).is('failure_alerted_at', null)
    if (error) throw new Error(`Failed to record cancellation refund alert: ${error.message}`)
  }

  /**
   * Update payment
   */
  async update(id: string, updates: UpdatePaymentData): Promise<Payment> {
    const supabase = await createClient()
    const { data, error } = await supabase
      .from('payments')
      .update(updates)
      .eq('id', id)
      .select()
      .single()

    if (error) {
      throw new Error(`Failed to update payment: ${error.message}`)
    }

    return data as Payment
  }

  /**
   * Find payments by renter
   */
  async findByRenter(renterId: string): Promise<Payment[]> {
    const supabase = await createClient()
    const { data, error } = await supabase
      .from('payments')
      .select('*')
      .eq('renter_id', renterId)
      .order('created_at', { ascending: false })

    if (error) {
      throw new Error(`Failed to fetch payments: ${error.message}`)
    }

    return (data || []) as Payment[]
  }

  /**
   * Find payments by venue
   */
  async findByVenue(venueId: string): Promise<Payment[]> {
    const supabase = await createClient()
    const { data, error } = await supabase
      .from('payments')
      .select('*')
      .eq('venue_id', venueId)
      .order('created_at', { ascending: false })

    if (error) {
      throw new Error(`Failed to fetch payments: ${error.message}`)
    }

    return (data || []) as Payment[]
  }

  /**
   * Find payments by status
   */
  async findByStatus(status: PaymentStatus): Promise<Payment[]> {
    const supabase = await createClient()
    const { data, error } = await supabase
      .from('payments')
      .select('*')
      .eq('status', status)
      .order('created_at', { ascending: false })

    if (error) {
      throw new Error(`Failed to fetch payments: ${error.message}`)
    }

    return (data || []) as Payment[]
  }
}
