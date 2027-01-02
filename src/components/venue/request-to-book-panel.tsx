'use client'

import { useCallback, useRef, useState } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { formatTime } from '@/utils/dateHelpers'
import { getVenueEssentials } from '@/lib/venueEssentials'
import type { RequestSchedule } from '@/services/requestWindowService'
import type { Venue } from '@/types'
import {
  useRequestToBookForm,
  type RequestToBookPolicy,
} from './request-to-book/use-request-to-book-form'
import {
  CopyRequestLink,
  RequestDetailsFields,
  RequestFormError,
  RequestInsuranceNote,
  RequestIntro,
  RequestPriceSummary,
  RequestSuccess,
  RequestTimeFields,
  buildRequestPath,
  formatRequestDate,
} from './request-to-book/request-form-parts'

export type { RequestToBookPolicy }
export { REQUEST_ACTIVITY_OPTIONS } from './request-to-book/use-request-to-book-form'

const DESKTOP_QUERY = '(min-width: 768px)'

function isDesktopViewport(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    && window.matchMedia(DESKTOP_QUERY).matches
}

/**
 * Venue page card for request-to-book venues, PeerSpace-style: pick a date and times,
 * see the estimate, then "Request a time". Phones finish in a bottom sheet; desktop
 * moves to the full request page with the chosen times.
 */
export function RequestToBookPanel({
  venue,
  venueAdminConfig = null,
  schedule = null,
  borderless = false,
}: {
  venue: Venue
  venueAdminConfig?: RequestToBookPolicy | null
  schedule?: RequestSchedule | null
  borderless?: boolean
}) {
  const router = useRouter()
  const pathname = usePathname()
  const [sheetOpen, setSheetOpen] = useState(false)
  const sheetRef = useRef<HTMLDivElement>(null)
  const showHintWindows = getVenueEssentials(venue) === null

  // A renter who signed in from the sheet comes back to it, filled in.
  const reopenSheetOnPhone = useCallback(() => {
    if (!isDesktopViewport()) setSheetOpen(true)
  }, [setSheetOpen])

  const form = useRequestToBookForm({ venue, venueAdminConfig, schedule, onResumed: reopenSheetOnPhone })

  const handleRequestTime = () => {
    if (!form.checkTime()) return

    if (isDesktopViewport()) {
      router.push(buildRequestPath(pathname, form))
      return
    }
    setSheetOpen(true)
  }

  const handleSend = () => {
    // The time can pass while the sheet is open; its fields are on the card behind it.
    if (!form.checkTime()) {
      setSheetOpen(false)
      return
    }
    void form.submit()
  }

  return (
    <div className={borderless ? 'min-w-0' : 'p-xl'}>
      <div className="min-w-0 space-y-s">
        <p className="break-words font-serif text-2xl text-secondary-50">Request your preferred time</p>
        <RequestIntro />
      </div>

      <div className={borderless ? 'mt-xl min-w-0 space-y-xl' : 'mt-l min-w-0 space-y-l'}>
        <RequestTimeFields form={form} showHintWindows={showHintWindows} borderless={borderless} />
        <RequestPriceSummary form={form} hourlyRate={venue.hourly_rate} />
        {!sheetOpen ? <RequestFormError message={form.error} /> : null}
        <Button type="button" className="w-full" onClick={handleRequestTime}>
          Request a time
        </Button>
        <CopyRequestLink form={form} venuePath={pathname} />
      </div>

      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent
          side="bottom"
          className="max-h-[90dvh] overflow-y-auto rounded-t-2xl outline-none"
          onOpenAutoFocus={(event) => {
            // Focusing the first field opens its list of activities on iPhones, so focus the sheet itself.
            event.preventDefault()
            sheetRef.current?.focus()
          }}
          ref={sheetRef}
        >
          {form.submitted ? (
            <div className="p-xl">
              <SheetTitle className="sr-only">Request sent</SheetTitle>
              <RequestSuccess form={form} />
            </div>
          ) : (
            <>
              <SheetHeader>
                <SheetTitle>Request to book</SheetTitle>
                <SheetDescription>
                  {formatRequestDate(form.date)} · {formatTime(form.startTime)} – {formatTime(form.endTime)}
                </SheetDescription>
              </SheetHeader>
              <div className="space-y-l px-xl pb-xl pt-l">
                <RequestDetailsFields form={form} />
                <RequestPriceSummary form={form} hourlyRate={venue.hourly_rate} />
                <RequestInsuranceNote venue={venue} />
                <RequestFormError message={form.error} />
                <Button type="button" className="w-full" onClick={handleSend} disabled={form.sending}>
                  {form.sending ? 'Sending...' : 'Send request'}
                </Button>
                <CopyRequestLink form={form} venuePath={pathname} />
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  )
}
