# Request metrics

How to read the three weekly numbers for First Presbyterian Church of Hollywood (FPCH).
Goals come from [the demo spec](../specs/fpch-demo.md), section 4.

| Number | Column | Goal |
| --- | --- | --- |
| Real requests per week | `real_requests` | 3 per week by Feb 8, 2027 |
| Median time from request to answer | `median_answer_minutes` | 60 to 120 minutes (internal, don't publish it) |
| Share of requests the church could say yes to | `accuracy_pct` | 90 (proposed) |

## Read them

1. Open the Supabase dashboard, choose the Play Bookings project, then **SQL Editor**.
2. Paste the query below and click **Run**. It only reads data.
3. The top row is this week. You get the last 8 weeks, including weeks with no requests.

```sql
with settings as (
  select '4dcff5d1-df04-4081-97dd-2aad958c0c40'::uuid as venue_id,
         -- Test accounts, in lowercase. Requests from these are never counted.
         array['jensenmiers@gmail.com'] as test_emails
),
requests as (
  select b.id, b.status, b.created_at,
         date_trunc('week', b.created_at at time zone 'America/Los_Angeles')::date as week
  from bookings b
  join users u on u.id = b.renter_id
  cross join settings s
  where b.venue_id = s.venue_id
    and lower(u.email) <> all (s.test_emails)
),
log as (
  select a.record_id, a.created_at,
         a.new_values->>'request_decision' as decision,
         a.new_values->>'decline_category' as decline_category,
         (a.new_values->>'answer_minutes')::numeric as answer_minutes
  from audit_logs a
  where a.table_name = 'bookings' and a.new_values ? 'request_decision'
),
scored as (
  select r.week, r.status, ans.decision,
         coalesce(ans.answer_minutes, extract(epoch from ans.created_at - r.created_at) / 60) as minutes,
         ans.decision = 'declined'
           and coalesce(ans.decline_category, 'time_unavailable') = 'time_unavailable' as miss,
         exists (
           select 1 from log c where c.record_id = r.id and c.decision = 'cancelled_by_venue'
         ) as venue_cancelled
  from requests r
  left join log ans on ans.record_id = r.id and ans.decision in ('confirmed', 'declined')
),
weeks as (
  select generate_series(
    date_trunc('week', now() at time zone 'America/Los_Angeles') - interval '7 weeks',
    date_trunc('week', now() at time zone 'America/Los_Angeles'),
    interval '1 week'
  )::date as week
)
select w.week as week_starting,
       count(s.week) as real_requests,
       round(percentile_cont(0.5) within group (order by s.minutes)::numeric) as median_answer_minutes,
       round(100.0 * count(*) filter (where s.decision = 'confirmed')
         / nullif(count(*) filter (where s.decision = 'confirmed' or s.miss), 0)) as accuracy_pct,
       count(*) filter (where s.decision = 'confirmed') as confirmed,
       count(*) filter (where s.miss) as declined_time,
       count(*) filter (where s.decision = 'declined' and not s.miss) as declined_other,
       count(*) filter (where s.status = 'pending') as still_waiting,
       count(*) filter (where s.decision is null and s.status = 'cancelled'
                         and not s.venue_cancelled) as unclassified_cancellations,
       count(*) filter (where s.decision is null and (s.status = 'confirmed' or s.venue_cancelled))
         as unmatched_confirmations,
       count(*) filter (where s.venue_cancelled) as cancelled_by_venue
from weeks w
left join scored s on s.week = w.week
group by w.week
order by w.week desc;
```

## What each number means

Weeks run Monday to Sunday, Los Angeles time. Every column is grouped by the week the
request was **made**, so last week's row can still change when you answer a request late.
At a few requests a week, one request moves the percentages a lot.

- **Real requests**: every request except those from the test accounts, whatever happened to it later.
- **Median answer time**: minutes from the request being saved to your click on Confirm or Decline
  in Super Admin. It measures your click, not Rocco's reply. Requests nobody has answered are not
  in the median, so check `still_waiting` too.
- **Accuracy**: `confirmed / (confirmed + declined_time)`. When you decline, "The church can't do this
  time" is a miss. "Something else" (insurance, a duplicate, spam) is left out, because it says nothing
  about the time. Declines from before the picker existed have no choice saved and count as misses.
- **Blank cells**: nothing to measure that week yet, such as no answers.

## Check for missing answers

A booking can change status even if the audit entry fails. Check these counts before using
the median and accuracy. Both calculations exclude requests without a recorded answer.

- `unclassified_cancellations` counts cancelled requests with no recorded answer or venue
  cancellation. A missing decline entry looks the same as a renter withdrawal.
- `unmatched_confirmations` counts confirmed bookings with no recorded answer, including
  those later cancelled through Super Admin. Those also count in `cancelled_by_venue`.

## Venue cancellations are separate

`cancelled_by_venue` counts bookings the church confirmed and then took back (**Cancel booking** in
Super Admin). It is not a decline: a recorded confirmation still counts as `confirmed`, and it changes neither
accuracy nor answer time.

## Answer from the Super Admin Bookings tab

The query only recognizes answers and cancellations made on that tab. If an admin or the venue owner
cancels from My Bookings instead, the query cannot identify who cancelled it.
The tab also only offers Confirm and Decline before the requested time, so a request that
passes unanswered stays in `still_waiting` and never reaches the median or accuracy.

## Excluding test requests

Make test requests only from an account listed in `test_emails`. To add another account, add its
email in lowercase to that line, here and in any saved copy of the query:
`array['jensenmiers@gmail.com', 'another@example.com']`.

## PostHog

Use the query above as the source of truth. PostHog is useful for a quick look:

- `booking_request_confirmed` and `booking_request_declined` carry `answer_minutes`.
- `booking_request_declined` also carries `decline_category` (`time_unavailable` or `other`) and
  `was_confirmed`, which is `true` for a venue cancellation.

These events are recorded against the admin who answered, so they **include answers to test
requests**. `booking_request_submitted` is sent from the browser, so ad blockers can hide some.

## Where the data lives

Each recorded answer is one `audit_logs` row for the booking. Its `new_values` holds `request_decision`
(`confirmed`, `declined` or `cancelled_by_venue`), plus `answer_minutes` and `decline_category` where
they apply. Older answers have no `answer_minutes`, so the query works it out from the timestamps.
