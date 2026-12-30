create table public.booking_cancellation_refunds (
  booking_id uuid not null unique references public.bookings(id) on delete cascade,
  stripe_refund_id text primary key,
  amount_cents integer not null check (amount_cents > 0),
  status text not null check (status in ('pending', 'succeeded', 'failed')),
  failure_alerted_at timestamptz
);

alter table public.booking_cancellation_refunds enable row level security;
revoke all on public.booking_cancellation_refunds from public, anon, authenticated;
grant select, insert, update on public.booking_cancellation_refunds to service_role;
