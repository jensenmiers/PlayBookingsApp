-- A pending Checkout session may not have a payment intent yet.
alter table public.payments add column stripe_checkout_session_id text;

create unique index payments_stripe_checkout_session_id_idx
  on public.payments (stripe_checkout_session_id)
  where stripe_checkout_session_id is not null;
