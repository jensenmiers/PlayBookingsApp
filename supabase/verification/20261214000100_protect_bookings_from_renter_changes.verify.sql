-- Verification for migration 20261214000100_protect_bookings_from_renter_changes.sql
--
-- Safe to run on production. Part 2 changes rows inside a DO block that ALWAYS ends
-- with RAISE EXCEPTION, so Postgres rolls back every change it made. The message is the result:
--   "VERIFY PASSED ..."  -> the trigger works
--   "VERIFY FAILED ..."  -> lists what went wrong
--   "VERIFY ABORTED ..." -> no suitable venue or user to test with
-- An "ERROR" status from the SQL editor or client is expected; read the message.


-- ─── Part 1: read-only check ─────────────────────────────────────────────────

-- Expect exactly one row, tgenabled = 'O' (enabled), BEFORE INSERT OR UPDATE.
SELECT tgname, tgenabled, pg_get_triggerdef(oid) AS definition
FROM pg_trigger
WHERE tgrelid = 'public.bookings'::regclass
  AND tgname = 'protect_bookings_from_renter_changes';


-- ─── Part 2: behaviour test (always rolled back) ─────────────────────────────

DO $verify$
DECLARE
  v        record;
  renter   uuid;
  booking  uuid;
  test     record;
  touched  integer;
  allowed  boolean;
  failures text := '';
BEGIN
  SELECT id, owner_id, hourly_rate INTO v FROM public.venues WHERE is_active ORDER BY created_at LIMIT 1;
  SELECT id INTO renter FROM public.users
  WHERE NOT is_admin AND id <> v.owner_id ORDER BY created_at LIMIT 1;
  IF v.id IS NULL OR renter IS NULL THEN
    RAISE EXCEPTION 'VERIFY ABORTED: needs an active venue and a non-admin user who does not own it';
  END IF;

  -- Setup doubles as the check that a privileged role is not restricted (price 0 is allowed here).
  INSERT INTO public.bookings (venue_id, renter_id, date, start_time, end_time, status, total_amount)
  VALUES (v.id, renter, '2099-01-01', '10:00', '11:00', 'pending', 0)
  RETURNING id INTO booking;

  FOR test IN
    SELECT * FROM (VALUES
      ('renter confirms',            renter,     false, format('UPDATE public.bookings SET status = ''confirmed'' WHERE id = %L', booking)),
      ('renter reprices',            renter,     false, format('UPDATE public.bookings SET total_amount = 1 WHERE id = %L', booking)),
      ('renter approves insurance',  renter,     false, format('UPDATE public.bookings SET insurance_approved = NOT insurance_approved WHERE id = %L', booking)),
      ('renter inserts confirmed',   renter,     false, format('INSERT INTO public.bookings (venue_id, renter_id, date, start_time, end_time, status, total_amount) VALUES (%L, %L, ''2099-01-02'', ''10:00'', ''11:00'', ''confirmed'', %s)', v.id, renter, v.hourly_rate)),
      ('renter inserts own price',   renter,     false, format('INSERT INTO public.bookings (venue_id, renter_id, date, start_time, end_time, total_amount) VALUES (%L, %L, ''2099-01-02'', ''10:00'', ''11:00'', %s)', v.id, renter, v.hourly_rate + 1)),
      ('owner changes renter',       v.owner_id, false, format('UPDATE public.bookings SET renter_id = %L WHERE id = %L', v.owner_id, booking)),
      ('renter books normally',      renter,     true,  format('INSERT INTO public.bookings (venue_id, renter_id, date, start_time, end_time, status, total_amount) VALUES (%L, %L, ''2099-01-02'', ''10:00'', ''11:00'', ''pending'', %s)', v.id, renter, v.hourly_rate)),
      ('owner confirms',             v.owner_id, true,  format('UPDATE public.bookings SET status = ''confirmed'' WHERE id = %L', booking)),
      ('renter cancels',             renter,     true,  format('UPDATE public.bookings SET status = ''cancelled'' WHERE id = %L', booking))
    ) AS t(label, actor, expect_allowed, statement)
  LOOP
    -- An admin owner may move bookings, so the owner restriction cannot be tested with one.
    CONTINUE WHEN test.label = 'owner changes renter'
      AND EXISTS (SELECT 1 FROM public.users WHERE id = v.owner_id AND is_admin);

    BEGIN
      PERFORM set_config('request.jwt.claims', json_build_object('sub', test.actor, 'role', 'authenticated')::text, true);
      PERFORM set_config('request.jwt.claim.sub', test.actor::text, true);
      SET LOCAL ROLE authenticated;
      EXECUTE test.statement;
      GET DIAGNOSTICS touched = ROW_COUNT;
      allowed := true;
      IF touched <> 1 THEN
        failures := failures || format(' [%s: reached %s rows - test setup problem]', test.label, touched);
      END IF;
    EXCEPTION WHEN insufficient_privilege THEN
      allowed := false;
    END;
    RESET ROLE;

    IF allowed <> test.expect_allowed THEN
      failures := failures || format(' [%s: %s]', test.label, CASE WHEN allowed THEN 'was allowed' ELSE 'was blocked' END);
    END IF;
  END LOOP;

  IF failures = '' THEN
    RAISE EXCEPTION 'VERIFY PASSED. All changes rolled back.';
  ELSE
    RAISE EXCEPTION 'VERIFY FAILED:%. All changes rolled back.', failures;
  END IF;
END
$verify$;
