-- Read-only. Pro shares of late cancellation fees, to be paid by hand.
--   what_to_do = 'pay the Pro'  : refund is recorded and the share is unpaid.
-- After paying, set that provider_payouts row's status to 'paid_out'.
select
  b.code,
  b.cancelled_at,
  p.full_name as pro,
  b.cancellation_fee,
  round(b.pro_payout * b.cancellation_fee / nullif(b.total_amount, 0), 2) as pro_share,
  case
    when o.status = 'paid_out' then 'already paid'
    when b.dispute_status in ('opened', 'refunded') then 'check the bank dispute first'
    when b.refunded_amount <> b.total_amount - b.cancellation_fee then 'check the refund first'
    when o.id is null then 'pay the Pro (no ledger row)'
    else 'pay the Pro'
  end as what_to_do
from public.bookings b
left join public.pros p on p.id::text = b.provider_id::text
left join public.provider_payouts o on o.booking_id = b.id
where b.status = 'cancelled' and b.cancellation_fee > 0
order by b.cancelled_at desc;
