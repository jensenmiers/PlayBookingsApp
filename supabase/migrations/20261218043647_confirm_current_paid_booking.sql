-- Serialize confirmation with refunds and intent replacement. Only the payment
-- service may request this transition. Never hold a lock during email delivery.
create function public.confirm_current_paid_booking(
  p_booking_id uuid, p_payment_id uuid, p_intent_id text
) returns setof public.bookings
language plpgsql security invoker set search_path = ''
as $$
begin
  perform 1 from public.payments
    where id = p_payment_id and booking_id = p_booking_id
      and stripe_payment_intent_id = p_intent_id and status = 'paid'
    for update;
  if not found then return; end if;

  update public.bookings set status = 'confirmed'
    where id = p_booking_id and status = 'pending';
  return query select * from public.bookings where id = p_booking_id;
end;
$$;

revoke execute on function public.confirm_current_paid_booking(uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.confirm_current_paid_booking(uuid, uuid, text) to service_role;
