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
