import { requireAuth } from '@/middleware/authMiddleware'
import { requireSuperAdmin } from '@/lib/superAdmin'
import { captureAfterResponse } from '@/lib/analytics/captureAfterResponse'
import { BookingRequestService, type BookingRequestDecisionResult } from '@/services/bookingRequestService'
import { handleApiError } from '@/utils/errorHandling'
import type { ApiResponse } from '@/types/api'

type RouteContext = { params: Promise<{ id: string; bookingId: string }> }

export async function POST(_request: Request, context: RouteContext): Promise<Response> {
  try {
    const auth = await requireAuth()
    requireSuperAdmin(auth)
    const { id: venueId, bookingId } = await context.params

    const result = await new BookingRequestService().confirm({
      venueId,
      bookingId,
      adminUserId: auth.userId,
    })

    captureAfterResponse({
      distinctId: auth.userId,
      event: 'booking_request_confirmed',
      properties: { venue_id: venueId, booking_id: bookingId, answer_minutes: result.answerMinutes },
    })

    const response: ApiResponse<BookingRequestDecisionResult> = {
      success: true,
      data: result,
      message: result.emailSent ? 'Request confirmed' : 'Request confirmed, but the email was not sent',
    }
    return Response.json(response)
  } catch (error) {
    return handleApiError(error)
  }
}

