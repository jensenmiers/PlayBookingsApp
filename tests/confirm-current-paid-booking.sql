-- psql -X -v ON_ERROR_STOP=1 -f tests/confirm-current-paid-booking.sql
-- Use only an empty disposable PostgreSQL database.
begin;
create role anon;
create role authenticated;
create role service_role;
create table public.bookings (id uuid primary key, status text);
create table public.payments (id uuid primary key, booking_id uuid, status text, stripe_payment_intent_id text);
\ir ../supabase/migrations/20261218043647_confirm_current_paid_booking.sql
do $$
declare
  b uuid := gen_random_uuid();
  p uuid := gen_random_uuid();
begin
  insert into public.bookings (id, status) values (b, 'pending');
  insert into public.payments (id, booking_id, status, stripe_payment_intent_id) values (p, b, 'paid', 'pi_A');
  if exists (select from public.confirm_current_paid_booking(b, p, 'pi_old')) then
    raise exception 'Replaced intent matched';
  end if;
  update public.payments set status = 'refunded' where id = p;
  if exists (select from public.confirm_current_paid_booking(b, p, 'pi_A'))
     or (select status from public.bookings where id = b) <> 'pending' then
    raise exception 'Refunded booking confirmed';
  end if;
  update public.payments set status = 'paid', stripe_payment_intent_id = 'pi_B' where id = p;
  if (select status from public.confirm_current_paid_booking(b, p, 'pi_B')) is distinct from 'confirmed' then
    raise exception 'Current paid intent did not confirm';
  end if;
  update public.bookings set status = 'cancelled' where id = b;
  if (select status from public.confirm_current_paid_booking(b, p, 'pi_B')) is distinct from 'cancelled' then
    raise exception 'Cancelled booking resurrected';
  end if;
end $$;
rollback;
