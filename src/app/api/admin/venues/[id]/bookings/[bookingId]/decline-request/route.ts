import * as z from 'zod'
import { requireAuth } from '@/middleware/authMiddleware'
import { requireSuperAdmin } from '@/lib/superAdmin'
import { captureAfterResponse } from '@/lib/analytics/captureAfterResponse'
import { BookingRequestService, type BookingRequestDecisionResult } from '@/services/bookingRequestService'
import { badRequest, handleApiError } from '@/utils/errorHandling'
import type { ApiResponse } from '@/types/api'

type RouteContext = { params: Promise<{ id: string; bookingId: string }> }

const declineSchema = z.object({
  cancelConfirmed: z.boolean().optional(),
  reason: z.string().trim().max(500).optional(),
  category: z.enum(['time_unavailable', 'other']).optional(),
})

export async function POST(request: Request, context: RouteContext): Promise<Response> {
  try {
    const auth = await requireAuth()
    requireSuperAdmin(auth)
    const { id: venueId, bookingId } = await context.params

    const rawBody = await request.text()
    let body: unknown = {}
    if (rawBody) {
      try {
        body = JSON.parse(rawBody)
      } catch {
        throw badRequest('Invalid request body')
      }
    }
    const parsed = declineSchema.safeParse(body)
    if (!parsed.success) {
      if (parsed.error.issues.some(issue => issue.path[0] === 'cancelConfirmed')) {
        throw badRequest('cancelConfirmed must be a boolean')
      }
      if (parsed.error.issues.some(issue => issue.path[0] === 'category')) {
        throw badRequest('Unknown decline category')
      }
      throw badRequest('Reason must be 500 characters or fewer')
    }

    if (!parsed.data.cancelConfirmed && !parsed.data.category) {
      throw badRequest('Decline category is required')
    }

    const result = await new BookingRequestService().decline({
      venueId,
      bookingId,
      adminUserId: auth.userId,
      reason: parsed.data.reason,
      category: parsed.data.category,
      cancelConfirmed: parsed.data.cancelConfirmed,
    })

    captureAfterResponse({
      distinctId: auth.userId,
      event: 'booking_request_declined',
      properties: {
        venue_id: venueId,
        booking_id: bookingId,
        was_confirmed: result.previousStatus === 'confirmed',
        answer_minutes: result.answerMinutes,
        decline_category: result.previousStatus === 'confirmed' ? undefined : parsed.data.category,
      },
    })

    const done = result.previousStatus === 'confirmed' ? 'Booking cancelled' : 'Request declined'

    const response: ApiResponse<BookingRequestDecisionResult> = {
      success: true,
      data: result,
      message: result.emailSent ? done : `${done}, but the email was not sent`,
    }
    return Response.json(response)
  } catch (error) {
    return handleApiError(error)
  }
}
