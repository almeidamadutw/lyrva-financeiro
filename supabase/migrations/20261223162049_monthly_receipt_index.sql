set local lock_timeout = '2s';
-- Dates are instants from Clinicorp projected into America/Sao_Paulo.
-- A single range scan covers all methods and both receipt states.
create index if not exists clinicorp_snapshot_mc_receipt_day_idx
  on public.clinicorp_payment_snapshot (
    unit_id,
    (coalesce(case when payment_received then private.clinicorp_posting_day(raw->>'ReceivedDate') end,
              private.clinicorp_posting_day(raw->>'ConfirmedDate')))
  )
  where not cancelled and (payment_received or payment_confirmed);
