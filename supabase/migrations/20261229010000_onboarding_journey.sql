-- ============================================================================
-- Onboarding journey — per-rep step completion.
--
-- The wizard (/onboarding) collects voice/profile inputs; this table records
-- which canonical setup steps a rep has finished, so the journey survives a
-- reload and is visible from the app shell. Completion is an explicit signal:
-- the reader merges stored rows with canonical state (assignments, targets,
-- schedules, training, dossiers) computed by src/lib/onboarding/journey.ts.
--
-- Additive only. Org-scoped, RLS follows the canonical current_org_id() /
-- public.is_admin() predicates used by every neighbouring table. There is no
-- delete policy: a step is reset to pending, never removed.
-- ============================================================================

create table if not exists onboarding_steps (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  rep_id uuid not null references reps(id) on delete cascade,
  journey text not null check (journey in ('employee', 'profile')),
  step_key text not null,
  position integer not null,
  status text not null default 'pending'
    check (status in ('pending', 'in_progress', 'complete', 'skipped')),
  completed_at timestamptz,
  updated_at timestamptz default now(),
  unique (organization_id, rep_id, journey, step_key)
);

alter table onboarding_steps enable row level security;

drop policy if exists onboarding_steps_select on onboarding_steps;
create policy onboarding_steps_select on onboarding_steps
  for select to authenticated
  using (organization_id = current_org_id());

drop policy if exists onboarding_steps_insert on onboarding_steps;
create policy onboarding_steps_insert on onboarding_steps
  for insert to authenticated
  with check (
    organization_id = current_org_id()
    and (rep_id = public.current_rep_id() or public.is_admin())
  );

drop policy if exists onboarding_steps_update on onboarding_steps;
create policy onboarding_steps_update on onboarding_steps
  for update to authenticated
  using (
    organization_id = current_org_id()
    and (rep_id = public.current_rep_id() or public.is_admin())
  )
  with check (
    organization_id = current_org_id()
    and (rep_id = public.current_rep_id() or public.is_admin())
  );
