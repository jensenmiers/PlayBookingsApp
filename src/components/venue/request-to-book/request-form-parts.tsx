'use client'

import { useState } from 'react'
import Link from 'next/link'
import { format } from 'date-fns'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { REQUEST_REPLY_PROMISE } from '@/lib/requestReplyCopy'
import { getVenueEssentials } from '@/lib/venueEssentials'
import type { Venue } from '@/types'
import { formatTime, parseLocalDate } from '@/utils/dateHelpers'
import { minutesToTime } from '@/utils/slotSplitting'
import {
  OTHER_ACTIVITY,
  REQUEST_ACTIVITY_OPTIONS,
  type RequestToBookForm,
} from './use-request-to-book-form'
import { formatCurrency } from '@/utils/currency'

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

const labelClassName = 'text-xs font-medium text-secondary-50/70'
const fieldClassName = 'box-border block w-full min-w-0 max-w-full appearance-none overflow-hidden'
const fieldWrapperClassName = 'relative w-full min-w-0 max-w-full overflow-hidden rounded-lg'
const selectClassName = 'flex h-11 w-full min-w-0 rounded-lg border border-secondary-50/10 bg-secondary-800 px-l text-base text-secondary-50 shadow-xs outline-none transition-[color,box-shadow] focus-visible:border-primary-400 focus-visible:ring-[3px] focus-visible:ring-primary-400/30 md:text-sm'
// iPhones zoom in on fields with text smaller than 16px (text-base).
const textareaClassName = 'flex w-full resize-none rounded-xl border border-input bg-secondary-800/80 px-l py-s text-base md:text-sm text-secondary-50 shadow-xs outline-none transition-[color,box-shadow] focus-visible:border-ring focus-visible:ring-ring/40 focus-visible:ring-[3px]'

function formatShortDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return format(new Date(year, month - 1, day), 'EEE, MMM d, yyyy')
}

/** Label with a red asterisk while the required field is still incomplete. Kept outside <label> so its accessible name stays clean. */
function RequiredLabel({ htmlFor, missing, children }: { htmlFor: string; missing: boolean; children: string }) {
  return (
    <div className="flex items-baseline gap-xxs">
      <label htmlFor={htmlFor} className={labelClassName}>{children}</label>
      {missing ? <span aria-hidden="true" className="text-xs font-medium text-destructive">*</span> : null}
    </div>
  )
}

export function formatRequestDate(date: string): string {
  const [year, month, day] = date.split('-').map(Number)
  return format(new Date(year, month - 1, day), 'EEEE, MMMM d, yyyy')
}

function getTimeProblemMessage(form: RequestToBookForm): string | null {
  if (form.unavailableDay === 'too_soon') return "It's too late to request this day. Try a later date."
  if (form.unavailableDay) return 'The venue has no open times on this day. Try another date.'
  if (form.startProblem === 'too_soon') {
    return `It's too late to request ${formatTime(form.startTime)}. Choose a later time.`
  }
  return form.outsideOpenHours ? 'This time is outside the open hours. Choose another time.' : null
}

/** Date on its own row; start and end side by side on one row, at every width. */
export function RequestTimeFields({
  form,
  showHintWindows = true,
  borderless = true,
}: {
  form: RequestToBookForm
  showHintWindows?: boolean
  borderless?: boolean
}) {
  const timeProblem = getTimeProblemMessage(form)

  return (
    <div className="min-w-0 space-y-l">
      {form.openWindows.length > 0 ? (
        <div className="space-y-s">
          <p className={labelClassName}>Open times</p>
          <div className="flex flex-wrap gap-s">
            {form.openWindows.map((window) => (
              <button
                key={`${window.date}-${window.open}-${window.close}`}
                type="button"
                onClick={() => form.applyWindow(window)}
                className={borderless
                  ? 'min-h-11 rounded-lg bg-secondary-800 px-m py-s text-left text-sm text-secondary-50/90 transition-colors hover:bg-secondary-700 hover:text-secondary-50'
                  : 'min-h-11 rounded-full border border-secondary-50/15 px-m py-xxs text-sm text-secondary-50/80 transition-colors hover:border-primary-400/50 hover:text-secondary-50'
                }
              >
                {format(parseLocalDate(window.date), 'EEE, MMM d')} · {formatTime(minutesToTime(window.open))}–{formatTime(minutesToTime(window.close))}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {showHintWindows && form.hintWindows.length > 0 ? (
        <div className="space-y-xs">
          <p className={labelClassName}>Usually open</p>
          <div className="flex flex-wrap gap-xs">
            {form.hintWindows.map((hint) => (
              <button
                key={`${hint.day_of_week}-${hint.start_time}-${hint.end_time}`}
                type="button"
                onClick={() => form.applyHint(hint)}
                className="rounded-full border border-secondary-50/15 px-m py-xxs text-xs text-secondary-50/80 transition-colors hover:border-primary-400/50 hover:text-secondary-50"
              >
                {DAY_LABELS[hint.day_of_week]} {formatTime(hint.start_time)}–{formatTime(hint.end_time)}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      <div className="min-w-0 space-y-xs">
        <RequiredLabel htmlFor="request-date" missing={!form.date}>Date</RequiredLabel>
        <div className={fieldWrapperClassName}>
          {/* Native picker underneath; its text is hidden so the overlay can show the weekday. */}
          <Input
            id="request-date"
            type="date"
            aria-required="true"
            min={form.minimumRequestDate}
            value={form.date}
            onChange={(event) => form.changeDate(event.target.value)}
            onClick={(event) => event.currentTarget.showPicker?.()}
            className={`${fieldClassName} ${form.date ? 'text-transparent' : ''}`}
          />
          {form.date ? (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 flex items-center px-l text-base text-secondary-50 md:text-sm"
            >
              {formatShortDate(form.date)}
            </span>
          ) : null}
        </div>
      </div>

      {form.scheduleNotPublished ? (
        <p className="text-sm text-secondary-50/60">
          The schedule has not been published for these dates yet. You can still request a time.
        </p>
      ) : null}

      {/* minmax(0,1fr): default 1fr uses minmax(auto,1fr) so WebKit select min-content widens the column */}
      <div data-testid="request-time-row" className="grid w-full min-w-0 max-w-full grid-cols-[repeat(2,minmax(0,1fr))] gap-m">
        <div className="min-w-0 space-y-xs">
          <RequiredLabel htmlFor="request-start-time" missing={!form.startOptions.includes(form.startTime)}>
            Start time
          </RequiredLabel>
          <div className={fieldWrapperClassName}>
            <select
              id="request-start-time"
              aria-required="true"
              value={form.startTime}
              onChange={(event) => form.changeStartTime(event.target.value)}
              className={`${selectClassName} ${fieldClassName}`}
            >
              {!form.startOptions.includes(form.startTime) ? <option value={form.startTime}>Choose a time</option> : null}
              {form.startOptions.map((time) => (
                <option key={time} value={time}>{formatTime(time)}</option>
              ))}
            </select>
          </div>
        </div>

        <div className="min-w-0 space-y-xs">
          <RequiredLabel htmlFor="request-end-time" missing={!form.endOptions.includes(form.endTime)}>
            End time
          </RequiredLabel>
          <div className={fieldWrapperClassName}>
            <select
              id="request-end-time"
              aria-required="true"
              value={form.endTime}
              onChange={(event) => form.setEndTime(event.target.value)}
              className={`${selectClassName} ${fieldClassName}`}
            >
              {!form.endOptions.includes(form.endTime) ? <option value={form.endTime}>Choose a time</option> : null}
              {form.endOptions.map((time) => (
                <option key={time} value={time}>{formatTime(time)}</option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div role="group" aria-label="Length" className="flex gap-xs">
        {[1, 2].map((durationHours) => {
          const endTime = form.endOptions[durationHours - 1]
          const selected = form.endTime === endTime
          return (
            <button
              key={durationHours}
              type="button"
              aria-pressed={selected}
              disabled={!endTime}
              onClick={() => form.setEndTime(endTime)}
              className={`min-h-11 rounded-full px-l text-sm font-medium transition-colors disabled:opacity-40 ${
                selected ? 'bg-secondary-700 text-secondary-50' : 'text-secondary-50/70 hover:text-secondary-50'
              }`}
            >
              {durationHours === 1 ? '1 hour' : '2 hours'}
            </button>
          )
        })}
      </div>

      {timeProblem ? (
        <div className="space-y-s">
          <p className="text-sm text-secondary-50/60">{timeProblem}</p>
          {form.nextOpening ? (
            <Button type="button" variant="outline" onClick={form.applyNextOpening}>
              Use {formatShortDate(form.nextOpening.date)} at {formatTime(form.nextOpening.startTime)}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

/** Path to the request page for the chosen time. Opening it restores the date, start and end. */
export function buildRequestPath(venuePath: string, form: RequestToBookForm): string {
  const params = new URLSearchParams({ date: form.date, start: form.startTime, end: form.endTime })
  return `${venuePath}/request?${params.toString()}`
}

/** Copies a link to the exact date and time, for a group chat. */
export function CopyRequestLink({ form, venuePath }: { form: RequestToBookForm; venuePath: string }) {
  const [result, setResult] = useState<{ path: string; copied: boolean } | null>(null)
  if (!form.endOptions.includes(form.endTime)) return null

  const path = buildRequestPath(venuePath, form)
  // A link copied for an earlier choice no longer matches what is on screen.
  const current = result?.path === path ? result : null

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${path}`)
      setResult({ path, copied: true })
    } catch {
      setResult({ path, copied: false })
    }
  }

  return (
    <div className="space-y-xs">
      <Button type="button" variant="ghost" className="min-h-11 w-full" onClick={() => void copy()}>
        {current?.copied ? 'Link copied' : 'Copy link'}
      </Button>
      {current && !current.copied ? (
        <Input
          aria-label="Link to this time"
          readOnly
          value={`${window.location.origin}${path}`}
          onFocus={(event) => event.currentTarget.select()}
        />
      ) : null}
    </div>
  )
}

export function RequestPriceSummary({ form, hourlyRate }: { form: RequestToBookForm; hourlyRate: number }) {
  if (!form.endOptions.includes(form.endTime)) {
    return null
  }

  return (
    <div className="space-y-xs pt-s text-sm">
      <div className="flex items-center justify-between gap-l">
        <span className="text-secondary-50/60">
          {formatCurrency(hourlyRate)} × {form.hours} {form.hours === 1 ? 'hour' : 'hours'}
        </span>
        <span className="font-semibold text-secondary-50">{formatCurrency(form.estimatedTotal)}</span>
      </div>
      <p className="text-xs text-secondary-50/50">
        Estimate only. The venue confirms the final price. No payment now.
      </p>
    </div>
  )
}

export function RequestDetailsFields({ form }: { form: RequestToBookForm }) {
  return (
    <div className="min-w-0 space-y-l">
      <div className="space-y-xs">
        <RequiredLabel htmlFor="request-activity" missing={!form.activity}>What are you planning?</RequiredLabel>
        <select
          id="request-activity"
          aria-required="true"
          value={form.activityChoice}
          onChange={(event) => form.setActivityChoice(event.target.value)}
          className={selectClassName}
        >
          <option value="" disabled>Choose one</option>
          {REQUEST_ACTIVITY_OPTIONS.map((option) => (
            <option key={option} value={option}>{option}</option>
          ))}
          <option value={OTHER_ACTIVITY}>{OTHER_ACTIVITY}</option>
        </select>
        {form.activityChoice === OTHER_ACTIVITY ? (
          <Input
            aria-label="Describe your plans"
            aria-required="true"
            value={form.activityOther}
            maxLength={120}
            placeholder="e.g. Volleyball practice"
            onChange={(event) => form.setActivityOther(event.target.value)}
          />
        ) : null}
      </div>

      <div className="space-y-xs">
        <label htmlFor="request-notes" className={labelClassName}>Note for the venue (optional)</label>
        <textarea
          id="request-notes"
          rows={3}
          value={form.notes}
          onChange={(event) => form.setNotes(event.target.value)}
          className={textareaClassName}
          placeholder="Group size, equipment, or anything the venue should know."
        />
      </div>

      {form.user ? (
        <div className="space-y-xs">
          <RequiredLabel htmlFor="request-phone" missing={!form.phone.trim()}>Phone</RequiredLabel>
          <Input
            id="request-phone"
            aria-required="true"
            type="tel"
            autoComplete="tel"
            value={form.phone}
            maxLength={40}
            placeholder="So the venue can reach you"
            onChange={(event) => form.setPhoneInput(event.target.value)}
          />
        </div>
      ) : null}
    </div>
  )
}

export function RequestIntro() {
  return (
    <p className="text-sm text-secondary-50/60">
      This is a request, not a booking, and you won&apos;t be charged. {REQUEST_REPLY_PROMISE}
    </p>
  )
}

/** How to meet the venue's insurance requirement. Guidance only: nothing to upload or tick. */
export function RequestInsuranceNote({ venue }: { venue: Venue }) {
  const essentials = getVenueEssentials(venue)
  if (!venue.insurance_required || !essentials) return null

  return (
    <div className="space-y-s text-sm text-secondary-50/60">
      {essentials.insurance.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
    </div>
  )
}

export function RequestFormError({ message }: { message: string | null }) {
  if (!message) return null
  return (
    <p role="alert" className="text-sm text-destructive">
      {message}
    </p>
  )
}

export function RequestSuccess({ form }: { form: RequestToBookForm }) {
  return (
    <div>
      <p className="font-serif text-2xl text-secondary-50">Request sent. You&apos;re not booked yet.</p>
      <p className="mt-s text-sm text-secondary-50/70">
        {REQUEST_REPLY_PROMISE}
      </p>
      <dl className="mt-xl space-y-m text-sm">
        <SummaryRow label="Date" value={formatRequestDate(form.date)} />
        <SummaryRow label="Time" value={`${formatTime(form.startTime)} – ${formatTime(form.endTime)}`} />
        <SummaryRow label="Planning" value={form.activity} />
        <SummaryRow label="Estimated total" value={formatCurrency(form.estimatedTotal)} />
      </dl>
      <Button asChild variant="secondary" className="mt-xl w-full">
        <Link href="/my-bookings">View my requests</Link>
      </Button>
    </div>
  )
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-l">
      <dt className="text-secondary-50/50">{label}</dt>
      <dd className="font-medium text-secondary-50">{value}</dd>
    </div>
  )
}
