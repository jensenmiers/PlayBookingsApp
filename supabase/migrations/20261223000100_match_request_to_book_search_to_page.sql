-- Make search show the same open windows as the venue page for request-to-book venues.
--
-- Before: one pending request hid a whole synced window, and a window disappeared as soon as its
-- opening time fell inside the notice period.
-- Now, for request-to-book venues only, this matches src/services/requestWindowService.ts and
-- getRequestableWindows in the request form: touching windows join, only confirmed bookings remove
-- time (and only their own hours), and windows are trimmed to the notice cutoff.
-- External calendar blocks and recurring bookings are ignored on purpose, like the page does.
-- See Known Gaps in DATABASE_STRUCTURE.md.
--
-- Instant and approval venues keep their query; it only gains a filter leaving out request-to-book
-- venues. To undo this, run get_regular_available_slot_instances from
-- 20260514000100_exact_minimum_advance_policy.sql again.

CREATE OR REPLACE FUNCTION public.get_regular_available_slot_instances(
  p_venue_id UUID DEFAULT NULL,
  p_date_from DATE DEFAULT NULL,
  p_date_to DATE DEFAULT NULL,
  p_date_filter DATE DEFAULT NULL
)
RETURNS TABLE (
  venue_id UUID,
  slot_id UUID,
  slot_date DATE,
  start_time TIME,
  end_time TIME,
  action_type public.slot_action_type
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
  WITH now_pt AS (
    SELECT timezone('America/Los_Angeles', now()) AS ts
  ),
  base_regular_slots AS (
    SELECT
      si.venue_id,
      si.id AS slot_id,
      si.date AS slot_date,
      si.start_time,
      si.end_time,
      si.action_type,
      COALESCE(vac.drop_in_enabled, false) AS drop_in_enabled
    FROM public.slot_instances si
    JOIN public.venues v ON v.id = si.venue_id AND v.booking_mode <> 'request_to_book'
    LEFT JOIN public.venue_admin_configs vac ON vac.venue_id = si.venue_id
    CROSS JOIN now_pt
    WHERE si.is_active = true
      AND si.action_type IN ('instant_book', 'request_private')
      AND (p_venue_id IS NULL OR si.venue_id = p_venue_id)
      AND (
        (p_date_filter IS NOT NULL AND si.date = p_date_filter)
        OR (
          p_date_filter IS NULL
          AND p_date_from IS NOT NULL
          AND p_date_to IS NOT NULL
          AND si.date BETWEEN p_date_from AND p_date_to
        )
        OR (
          p_date_filter IS NULL
          AND p_date_from IS NOT NULL
          AND p_date_to IS NULL
          AND si.date >= p_date_from
        )
        OR (
          p_date_filter IS NULL
          AND p_date_from IS NULL
          AND p_date_to IS NOT NULL
          AND si.date <= p_date_to
        )
        OR (
          p_date_filter IS NULL
          AND p_date_from IS NULL
          AND p_date_to IS NULL
        )
      )
      AND (si.date + si.start_time) >= (
        now_pt.ts + make_interval(hours => (
          COALESCE(vac.min_advance_booking_days, 0) * 24
          + COALESCE(vac.min_advance_lead_time_hours, 0)
        ))
      )
      AND NOT (
        si.date = ANY(COALESCE(vac.blackout_dates, '{}'::date[]))
      )
      AND NOT (
        si.date = ANY(COALESCE(vac.holiday_dates, '{}'::date[]))
      )
  ),
  -- Request-to-book venues: the same windows the venue page shows.
  -- Times are minutes after midnight, so touching windows join and bookings can be cut out.
  request_days AS (
    SELECT
      si.venue_id,
      si.date,
      range_agg(int4range(
        FLOOR(EXTRACT(EPOCH FROM si.start_time) / 60)::int,
        FLOOR(EXTRACT(EPOCH FROM si.end_time) / 60)::int
      )) AS open_minutes
    FROM public.slot_instances si
    JOIN public.venues v ON v.id = si.venue_id AND v.booking_mode = 'request_to_book'
    CROSS JOIN now_pt
    WHERE si.is_active = true
      AND si.action_type IN ('instant_book', 'request_private')
      AND si.date >= now_pt.ts::date
      AND (p_venue_id IS NULL OR si.venue_id = p_venue_id)
      AND (p_date_filter IS NULL OR si.date = p_date_filter)
      AND (p_date_filter IS NOT NULL OR p_date_from IS NULL OR si.date >= p_date_from)
      AND (p_date_filter IS NOT NULL OR p_date_to IS NULL OR si.date <= p_date_to)
    GROUP BY si.venue_id, si.date
  ),
  request_windows AS (
    SELECT
      rd.venue_id,
      rd.date,
      lower(open_window.minutes * hours.minutes) AS opens,
      upper(open_window.minutes * hours.minutes) AS closes,
      -- The first minute that leaves the full notice plus the form's 30 minutes to fill it in.
      -- Counted in real time, so it stays right when the clocks change. Stops at the end of the
      -- day, so a mistyped notice period cannot overflow and break search for every venue.
      LEAST(24 * 60, EXTRACT(EPOCH FROM (
        ((now() + make_interval(
          hours => COALESCE(vac.min_advance_booking_days, 0) * 24
            + COALESCE(vac.min_advance_lead_time_hours, 0),
          mins => 30
        )) AT TIME ZONE 'America/Los_Angeles') - rd.date::timestamp
      )) / 60) AS cutoff
    FROM request_days rd
    LEFT JOIN public.venue_admin_configs vac ON vac.venue_id = rd.venue_id
    -- Only confirmed bookings take time away: the venue decides between pending requests.
    CROSS JOIN LATERAL unnest(rd.open_minutes - COALESCE((
      SELECT range_agg(int4range(
        FLOOR(EXTRACT(EPOCH FROM b.start_time) / 60)::int,
        FLOOR(EXTRACT(EPOCH FROM b.end_time) / 60)::int
      ))
      FROM public.bookings b
      WHERE b.venue_id = rd.venue_id
        AND b.date = rd.date
        AND b.status = 'confirmed'
        AND b.start_time < b.end_time
    ), '{}'::int4multirange)) AS open_window(minutes)
    -- The server turns down requests outside operating hours. With none set, the form uses 6 AM to 11 PM.
    CROSS JOIN LATERAL (
      -- Read as text: the admin form accepts a typo like 25:00, and a failed cast here would
      -- break search for every venue.
      SELECT int4range(typed.opens, GREATEST(typed.opens, typed.closes)) AS minutes
      FROM jsonb_to_recordset(vac.operating_hours) AS h(day_of_week INT, start_time TEXT, end_time TEXT)
      CROSS JOIN LATERAL (
        SELECT
          split_part(h.start_time, ':', 1)::int * 60 + split_part(h.start_time, ':', 2)::int AS opens,
          split_part(h.end_time, ':', 1)::int * 60 + split_part(h.end_time, ':', 2)::int AS closes
      ) AS typed
      WHERE h.day_of_week = EXTRACT(DOW FROM rd.date)
      UNION ALL
      SELECT int4range(6 * 60, 23 * 60)
      WHERE COALESCE(jsonb_array_length(vac.operating_hours), 0) = 0
    ) AS hours
    WHERE NOT (rd.date = ANY(COALESCE(vac.blackout_dates, '{}'::date[])))
      AND NOT (rd.date = ANY(COALESCE(vac.holiday_dates, '{}'::date[])))
  ),
  -- A window that opens too soon starts at the next half hour instead.
  trimmed_windows AS (
    SELECT
      rw.venue_id,
      rw.date,
      CASE WHEN rw.opens >= rw.cutoff THEN rw.opens ELSE CEIL(rw.cutoff / 30)::int * 30 END AS start_minute,
      rw.closes AS end_minute
    FROM request_windows rw
  )
  SELECT
    rs.venue_id,
    rs.slot_id,
    rs.slot_date,
    rs.start_time,
    rs.end_time,
    rs.action_type
  FROM base_regular_slots rs
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.external_availability_blocks eab
    WHERE eab.venue_id = rs.venue_id
      AND eab.status = 'active'
      AND tstzrange(eab.start_at, eab.end_at, '[)') && tstzrange(
        (rs.slot_date + rs.start_time) AT TIME ZONE 'America/Los_Angeles',
        (rs.slot_date + rs.end_time) AT TIME ZONE 'America/Los_Angeles',
        '[)'
      )
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.bookings b
    WHERE b.venue_id = rs.venue_id
      AND b.date = rs.slot_date
      AND b.status IN ('pending', 'confirmed')
      AND rs.start_time < b.end_time
      AND rs.end_time > b.start_time
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.recurring_bookings rb
    WHERE rb.venue_id = rs.venue_id
      AND rb.date = rs.slot_date
      AND rb.status IN ('pending', 'confirmed')
      AND rs.start_time < rb.end_time
      AND rs.end_time > rb.start_time
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.slot_instances di
    WHERE rs.drop_in_enabled = true
      AND di.venue_id = rs.venue_id
      AND di.is_active = true
      AND di.action_type = 'info_only_open_gym'
      AND di.blocks_inventory = true
      AND di.date = rs.slot_date
      AND rs.start_time < di.end_time
      AND rs.end_time > di.start_time
  )
  UNION ALL
  SELECT
    tw.venue_id,
    source.id,
    tw.date,
    make_time(tw.start_minute / 60, tw.start_minute % 60, 0),
    make_time(tw.end_minute / 60, tw.end_minute % 60, 0),
    source.action_type
  FROM trimmed_windows tw
  -- The synced slot the window starts in.
  CROSS JOIN LATERAL (
    SELECT si.id, si.action_type
    FROM public.slot_instances si
    WHERE si.venue_id = tw.venue_id
      AND si.date = tw.date
      AND si.is_active = true
      AND si.action_type IN ('instant_book', 'request_private')
      AND EXTRACT(EPOCH FROM si.end_time) / 60 > tw.start_minute
    ORDER BY si.start_time, si.end_time, si.id
    LIMIT 1
  ) AS source
  WHERE tw.end_minute - tw.start_minute >= 60
  ORDER BY venue_id, slot_date, start_time;
$$;

COMMENT ON FUNCTION public.get_regular_available_slot_instances(UUID, DATE, DATE, DATE) IS
  'Canonical regular slot eligibility. Instant and approval venues: policy, blackout/holiday, external blocks, pending and confirmed bookings, and drop-in inventory blocking. Request-to-book venues: synced windows minus confirmed bookings, inside operating hours, trimmed to the notice cutoff, to match the venue page.';
