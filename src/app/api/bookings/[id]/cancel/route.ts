/**
 * Cancel Booking API Route
 * POST /api/bookings/:id/cancel - Cancel booking with 48-hour policy validation and refund
 */

import { NextRequest } from 'next/server'
import { BookingService } from '@/services/bookingService'
import { requireAuth } from '@/middleware/authMiddleware'
import { requireBookingAccess } from '@/middleware/rbacMiddleware'
import { validateRequest } from '@/middleware/validationMiddleware'
import { cancelBookingSchema } from '@/lib/validations/booking'
import { handleApiError } from '@/utils/errorHandling'
import type { ApiResponse } from '@/types/api'
import type { CancellationResult } from '@/types'
import { createClient } from '@/lib/supabase/server'
import { captureAfterResponse } from '@/lib/analytics/captureAfterResponse'
import { formatCurrency } from '@/utils/currency'

interface RouteContext {
  params: Promise<{ id: string }>
}

export async function POST(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params
    const auth = await requireAuth()
    const supabase = await createClient()

    await requireBookingAccess(supabase, id, auth)

    await validateRequest(request, cancelBookingSchema)

    const bookingService = new BookingService()
    const result = await bookingService.cancelBooking(id, auth.userId)

    captureAfterResponse({
      distinctId: auth.userId,
      event: 'booking_cancelled',
      properties: {
        booking_id: id,
        refund_issued: result.refundIssued,
        refund_amount: result.refundIssued ? result.refundAmount ?? 0 : 0,
        refund_status: result.refundStatus,
      },
    })

    let message = 'Booking cancelled successfully'
    if (result.refundIssued) {
      message = `Booking cancelled successfully. Refund of ${formatCurrency(result.refundAmount ?? 0)} has been processed.`
    } else if (result.refundStatus === 'pending') {
      message = 'Booking cancelled successfully. Your refund is pending.'
    } else if (result.refundStatus === 'failed') {
      message = 'Booking cancelled successfully. We’re reviewing your refund.'
    }

    const response: ApiResponse<CancellationResult> = {
      success: true,
      data: result,
      message,
    }

    return Response.json(response)
  } catch (error) {
    return handleApiError(error)
  }
}



