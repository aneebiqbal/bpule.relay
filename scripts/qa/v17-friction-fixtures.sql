-- V17 friction harness — deterministic staging fixture.
--
-- The shared staging clone carries organs of older runs (disabled catalog
-- lanes, allocations to non-executable seats) that make the canonical target
-- writer reject an otherwise valid save. This script gives the harness one
-- clean channel to measure against. It is idempotent and touches only the
-- disposable local clone (never production).
--
--   psql "$RELAY_STAGING_DATABASE_URL" -f scripts/qa/v17-friction-fixtures.sql
--
-- Channel: "A Solo LinkedIn" on "Solo profile" (org A) — PRIMARY A Admin and
-- the four canonical LinkedIn lanes, no allocations.

begin;

delete from daily_plan_allocations
 where plan_id in (
   select id from daily_target_plans
   where revenue_identity_id = '0e000000-4000-8000-0000-000000000003'
 );
delete from daily_target_plans
 where revenue_identity_id = '0e000000-4000-8000-0000-000000000003';
delete from identity_assignments
 where revenue_identity_id = '0e000000-4000-8000-0000-000000000003';

insert into identity_assignments (organization_id, revenue_identity_id, rep_id, role, priority, assigned_by)
values (
  '0a000000-4000-8000-0000-000000000001',
  '0e000000-4000-8000-0000-000000000003',
  '0a000000-4000-8000-0000-000000000002',
  'PRIMARY',
  1,
  '0a000000-4000-8000-0000-000000000001'
);

insert into daily_target_plans (organization_id, revenue_identity_id, activity_type, target_count, targetable, effective_from, active, created_by)
values
 ('0a000000-4000-8000-0000-000000000001','0e000000-4000-8000-0000-000000000003','connection_request',30,true,'2026-12-11',true,'0a000000-4000-8000-0000-000000000002'),
 ('0a000000-4000-8000-0000-000000000001','0e000000-4000-8000-0000-000000000003','dm',30,true,'2026-12-11',true,'0a000000-4000-8000-0000-000000000002'),
 ('0a000000-4000-8000-0000-000000000001','0e000000-4000-8000-0000-000000000003','followup',3,true,'2026-12-11',true,'0a000000-4000-8000-0000-000000000002'),
 ('0a000000-4000-8000-0000-000000000001','0e000000-4000-8000-0000-000000000003','prospect_extracted',15,true,'2026-12-11',true,'0a000000-4000-8000-0000-000000000002');

-- The LinkedIn catalog only ships the four first-touch activities, so the
-- "add another activity" picker has nothing valid to offer. Enable two more
-- real LinkedIn actions so a multi-activity selection is representable.
insert into execution_activity_definitions (channel_id, organization_id, key, label, targetable, enabled, effort_minutes, effective_from)
select '1a74399a-1c27-4453-8bcb-fbfba8665d3c', organization_id, key, label, targetable, enabled, effort_minutes, effective_from
from execution_activity_definitions
where channel_id = 'bfa56ba7-59ab-4d36-880d-ee0221079982'
  and key in ('application', 'proposal')
on conflict do nothing;

commit;
