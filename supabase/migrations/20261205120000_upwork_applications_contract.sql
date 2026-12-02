-- Upwork "Mark as Applied" failed with HTTP 500 because the migration set
-- never produced the production `upwork_applications` shape.
--
-- The original table (20261005000000_action_ledger_upwork.sql) carried a
-- status CHECK of ('draft','ready','submitted') and no proposal-version link.
-- Production replaced it in the externally-applied V5.1 cutover with the
-- submission/lifecycle columns and narrowed status to
-- ('submitted','archived').
--
-- `submit_upwork_application` inserts proposal_version_id and the lifecycle
-- columns, so on any database built from migrations the insert fails.
--
-- Additive and idempotent; no row is changed.

begin;

-- upwork_proposal_versions has the same history: production created it in the
-- externally-applied V5.1 cutover and no migration ever did.
create table if not exists upwork_proposal_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  job_id uuid not null,
  rep_id uuid,
  profile_id uuid,
  revenue_identity_id uuid,
  proposal_text text not null,
  model_tier text,
  prompt_version text,
  proof_refs jsonb not null default '[]'::jsonb,
  screening_answers jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

alter table upwork_applications
  add column if not exists proposal_version_id uuid references upwork_proposal_versions(id) on delete set null,
  add column if not exists interview_at timestamptz,
  add column if not exists won_at timestamptz,
  add column if not exists lost_at timestamptz,
  add column if not exists archived_at timestamptz;

-- Production vocabulary: a stored application is submitted (or archived).
alter table upwork_applications alter column status drop not null;
alter table upwork_applications alter column status set default 'submitted';
alter table upwork_applications drop constraint if exists upwork_applications_status_check;
alter table upwork_applications add constraint upwork_applications_status_check
  check (status in ('submitted', 'archived'));

commit;
