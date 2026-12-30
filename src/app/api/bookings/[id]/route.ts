/**
 * Booking by ID API Routes
 * GET /api/bookings/:id - Get booking
 * DELETE /api/bookings/:id - Delete booking (soft delete)
 */

import { NextRequest } from 'next/server'
import { BookingService } from '@/services/bookingService'
import { requireAuth } from '@/middleware/authMiddleware'
import { requireBookingAccess } from '@/middleware/rbacMiddleware'
import { handleApiError } from '@/utils/errorHandling'
import type { ApiResponse } from '@/types/api'
import type { Booking } from '@/types'
import { createClient } from '@/lib/supabase/server'
import { formatCurrency } from '@/utils/currency'

interface RouteContext {
  params: Promise<{ id: string }>
}

export async function GET(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params
    const auth = await requireAuth()
    const supabase = await createClient()

    await requireBookingAccess(supabase, id, auth)

    const bookingService = new BookingService()
    const booking = await bookingService.getBooking(id, auth.userId)

    const response: ApiResponse<Booking> = {
      success: true,
      data: booking,
    }

    return Response.json(response)
  } catch (error) {
    return handleApiError(error)
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  try {
    const { id } = await context.params
    const auth = await requireAuth()
    const supabase = await createClient()

    await requireBookingAccess(supabase, id, auth)

    const bookingService = new BookingService()
    
    // Check if hard delete is requested (for unpaid bookings during payment abandonment)
    const { searchParams } = new URL(request.url)
    const hardDelete = searchParams.get('hard') === 'true'

    if (hardDelete) {
      // Hard delete for unpaid bookings (payment abandonment)
      await bookingService.deleteUnpaidBooking(id, auth.userId)
      
      const response: ApiResponse<null> = {
        success: true,
        data: null,
        message: 'Booking deleted successfully',
      }
      return Response.json(response)
    }

    // Soft delete by cancelling (default behavior)
    const result = await bookingService.cancelBooking(id, auth.userId)

    let message = 'Booking cancelled successfully'
    if (result.refundIssued) {
      message = `Booking cancelled successfully. Refund of ${formatCurrency(result.refundAmount ?? 0)} issued.`
    } else if (result.refundStatus === 'pending') {
      message = 'Booking cancelled successfully. Your refund is pending.'
    } else if (result.refundStatus === 'failed') {
      message = 'Booking cancelled successfully. We’re reviewing your refund.'
    }

    const response: ApiResponse<Booking> = {
      success: true,
      data: result.booking,
      message,
    }

    return Response.json(response)
  } catch (error) {
    return handleApiError(error)
  }
}



