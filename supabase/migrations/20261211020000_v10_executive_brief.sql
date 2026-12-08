-- ============================================================================
-- V10 Executive Brief — persisted, scheduled leadership surface.
--
--   relay_executive_briefs  one deterministic brief per (org, day)
--
-- The brief is built only from stored rows; revenue stays NOT_TRACKED and any
-- pipeline figure carries its basis. The unique key makes generation idempotent:
-- a rerun on the same day replaces the cache row instead of appending.
--
-- Also widens operational_jobs so the scheduler plans EXECUTIVE_BRIEF and
-- BRAIN_DIGEST once per business day.
-- ============================================================================

alter table operational_jobs drop constraint if exists operational_jobs_job_kind_check;
alter table operational_jobs add constraint operational_jobs_job_kind_check
  check (job_kind in (
    'OPEN_DAY',
    'EVALUATE_REP_DAY',
    'EMIT_WARNING',
    'EMIT_ESCALATION',
    'CLOSE_MISSED_DAY',
    'PREPARE_CARRYOVER',
    'EVALUATE_FOLLOWUP',
    'ENQUEUE_EMAIL',
    'SYNC_MAILBOX',
    'SEND_EMAIL',
    'SEND_FOLLOWUP',
    'PROCESS_INBOUND_EMAIL',
    'RETRY_EMAIL',
    'DISCOVER_PROSPECTS',
    'CONTENT_RESEARCH',
    'EXECUTIVE_BRIEF',
    'BRAIN_DIGEST'
  ));

create table if not exists relay_executive_briefs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  brief_date date not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  unique (organization_id, brief_date)
);

alter table relay_executive_briefs enable row level security;

drop policy if exists relay_executive_briefs_select on relay_executive_briefs;
create policy relay_executive_briefs_select on relay_executive_briefs
  for select to authenticated
  using (organization_id = current_org_id());

drop policy if exists relay_executive_briefs_insert on relay_executive_briefs;
create policy relay_executive_briefs_insert on relay_executive_briefs
  for insert to authenticated
  with check (organization_id = current_org_id());

drop policy if exists relay_executive_briefs_update on relay_executive_briefs;
create policy relay_executive_briefs_update on relay_executive_briefs
  for update to authenticated
  using (organization_id = current_org_id())
  with check (organization_id = current_org_id());

comment on table relay_executive_briefs is
  'Idempotent per-day executive brief cache (one row per org per day).';
