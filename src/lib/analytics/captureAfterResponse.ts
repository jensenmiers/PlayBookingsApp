import { after } from 'next/server'
import type { PostHog } from 'posthog-node'
import { getPostHogClient } from '@/lib/posthog-server'

/**
 * Sends a PostHog event once the response is on its way to the user.
 *
 * Call it after the work is saved. When PostHog is down, flush() retries for
 * seconds and then throws, which must not delay or fail the request.
 */
export function captureAfterResponse(event: Parameters<PostHog['capture']>[0]): void {
  after(async () => {
    try {
      const posthog = getPostHogClient()
      posthog.capture(event)
      await posthog.flush()
    } catch (error) {
      console.error(`Failed to capture ${event.event}`, error)
    }
  })
}
