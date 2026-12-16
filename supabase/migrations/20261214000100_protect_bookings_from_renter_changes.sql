-- Enforce in the database which booking fields each role may set.
--
-- RLS decides whose rows a request can reach; this trigger decides what it may change.
--
-- For requests made as anon/authenticated by a non-admin, this trigger rejects:
--   INSERT: any status except pending, insurance_approved at a venue that requires insurance,
--     and a total_amount that is not the venue's hourly rate times the duration.
--   UPDATE by the venue owner: moving the booking to another venue or renter.
--   UPDATE by the renter: anything except cancelling, notes and recurrence.
-- service_role, postgres (SQL editor, migrations) and SECURITY DEFINER functions are not affected.

CREATE OR REPLACE FUNCTION public.protect_bookings_from_renter_changes()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  renter_editable CONSTANT text[] := ARRAY['status', 'notes', 'recurring_type', 'recurring_end_date', 'updated_at'];
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') THEN
    RETURN NEW;
  END IF;

  IF EXISTS (SELECT 1 FROM public.users WHERE id = auth.uid() AND is_admin) THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'pending' THEN
      RAISE EXCEPTION 'New bookings must be pending' USING ERRCODE = '42501';
    END IF;

    IF NEW.insurance_approved AND NOT EXISTS (
      SELECT 1 FROM public.venues WHERE id = NEW.venue_id AND insurance_required IS NOT TRUE
    ) THEN
      RAISE EXCEPTION 'Insurance must be approved by an admin' USING ERRCODE = '42501';
    END IF;

    -- Payment charges the stored total_amount. Same formula as BookingService.createBooking;
    -- the one-cent tolerance covers rounding.
    IF NOT EXISTS (
      SELECT 1 FROM public.venues
      WHERE id = NEW.venue_id
        AND abs(NEW.total_amount - hourly_rate * extract(epoch FROM NEW.end_time - NEW.start_time) / 3600) <= 0.01
    ) THEN
      RAISE EXCEPTION 'Booking total does not match the venue rate' USING ERRCODE = '42501';
    END IF;

    RETURN NEW;
  END IF;

  IF NEW.venue_id <> OLD.venue_id OR NEW.renter_id <> OLD.renter_id THEN
    RAISE EXCEPTION 'A booking cannot be moved to another venue or renter' USING ERRCODE = '42501';
  END IF;

  -- Use the stored venue, so a renter cannot pass as owner by changing venue_id.
  IF EXISTS (SELECT 1 FROM public.venues WHERE id = OLD.venue_id AND owner_id = auth.uid()) THEN
    RETURN NEW;
  END IF;

  IF (to_jsonb(NEW) - renter_editable) IS DISTINCT FROM (to_jsonb(OLD) - renter_editable) THEN
    RAISE EXCEPTION 'Renters cannot change these booking details' USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status
    AND NOT (OLD.status IN ('pending', 'confirmed') AND NEW.status IS NOT DISTINCT FROM 'cancelled')
  THEN
    RAISE EXCEPTION 'Renters can only cancel a booking' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_bookings_from_renter_changes ON public.bookings;

CREATE TRIGGER protect_bookings_from_renter_changes
BEFORE INSERT OR UPDATE ON public.bookings
FOR EACH ROW
EXECUTE FUNCTION public.protect_bookings_from_renter_changes();
