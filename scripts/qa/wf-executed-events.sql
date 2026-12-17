-- Workforce OS acceptance — executed events behind the 30-email requirement.
--
-- `/api/accountability/event` writes the canonical completion ledger
-- (`daily_accountability`). Performance counts *executed* events
-- (`action_events`), which a real send emits through the action ledger. The
-- fixture mirrors both canonical records so every surface reconciles on the
-- same twelve actions. Idempotent: re-running adds nothing.
--
-- Isolated local clone only. Never run against production.
insert into action_events (
  organization_id,
  actor_type,
  actor_id,
  sender_profile_id,
  action_type,
  execution_status,
  channel,
  occurred_at,
  idempotency_key
)
select
  '11111111-1111-1111-1111-111111111111',
  'rep',
  'aaaaaaaa-0000-0000-0000-000000000003',
  '22222222-0000-4000-8000-000000000002',
  'EMAIL_SENT',
  'sent',
  'email',
  timestamptz '2026-12-17 09:00:00+05' + (g || ' minutes')::interval,
  'wf-accept-exec-2026-12-17-' || g
from generate_series(1, 12) as g
on conflict do nothing;

-- Link the completion ledger to those exact ledger events, the way a real send
-- does. Team's channel drill-down reveals records through these ids.
update daily_accountability da
   set source_event_ids = (
     select array_agg(e.id::text order by e.idempotency_key)
       from action_events e
      where e.organization_id = '11111111-1111-1111-1111-111111111111'
        and e.idempotency_key like 'wf-accept-exec-%'
   )
 where da.organization_id = '11111111-1111-1111-1111-111111111111'
   and da.rep_id = 'aaaaaaaa-0000-0000-0000-000000000003'
   and da.revenue_identity_id = '22222222-0000-4000-8000-000000002103'
   and da.target_date = '2026-12-17';
