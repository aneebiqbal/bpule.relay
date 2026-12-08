-- ============================================================================
-- BD onboarding — exercise progress.
--
-- The eight-day curriculum itself is approved, versioned content in
-- src/lib/training/curriculum.ts (the same pattern as company knowledge).
-- Only per-rep progress is stored: one row per (org, rep, exercise).
--
-- Additive only. RLS is organisation-scoped; managers reach team readiness
-- through the same org boundary, never by bypassing it.
-- ============================================================================

create table if not exists training_progress (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  rep_id uuid not null references reps(id) on delete cascade,
  exercise_id text not null,
  status text not null default 'not_started'
    check (status in ('not_started', 'in_progress', 'submitted', 'passed', 'needs_coaching')),
  score int check (score is null or (score between 0 and 100)),
  answer text,
  feedback text,
  reviewed_by uuid references reps(id) on delete set null,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, rep_id, exercise_id)
);

create index if not exists training_progress_org_rep_idx
  on training_progress (organization_id, rep_id);

alter table training_progress enable row level security;

drop policy if exists training_progress_select on training_progress;
create policy training_progress_select on training_progress
  for select using (organization_id = current_org_id());

drop policy if exists training_progress_insert on training_progress;
create policy training_progress_insert on training_progress
  for insert with check (organization_id = current_org_id());

drop policy if exists training_progress_update on training_progress;
create policy training_progress_update on training_progress
  for update using (organization_id = current_org_id());

comment on table training_progress is
  'BD onboarding exercise progress. Curriculum is static approved content; this table stores each rep''s status, answer, score and manager feedback.';
comment on column training_progress.score is
  'Manager-reviewed 0-100. Null until reviewed — never self-assigned.';
