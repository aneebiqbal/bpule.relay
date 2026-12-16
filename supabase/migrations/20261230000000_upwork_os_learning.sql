-- ============================================================================
-- Upwork OS — acquisition learning recommendations.
--
-- Bounded, reviewable improvements derived from confirmed applications and
-- their real outcomes. A recommendation is PROPOSED until a human approves or
-- dismisses it; Relay never silently rewrites a professional fact, a profile
-- title or a communication preference.
-- ============================================================================

begin;

create table if not exists upwork_os_learning_recommendations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  code text not null,
  category text not null,
  severity text not null check (severity in ('recurring','isolated')),
  observed_count integer not null default 1,
  hypothesis text not null,
  recommendation text not null,
  evidence jsonb not null default '[]'::jsonb,
  status text not null default 'proposed' check (status in ('proposed','approved','dismissed')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references reps(id) on delete set null
);
create index if not exists upwork_os_learning_recommendations_org_idx on upwork_os_learning_recommendations (organization_id, created_at desc);
create index if not exists upwork_os_learning_recommendations_status_idx on upwork_os_learning_recommendations (organization_id, status);

alter table public.upwork_os_learning_recommendations enable row level security;
drop policy if exists "upwork_os_select" on public.upwork_os_learning_recommendations;
create policy "upwork_os_select" on public.upwork_os_learning_recommendations for select to authenticated using (organization_id = current_org_id());
drop policy if exists "upwork_os_insert" on public.upwork_os_learning_recommendations;
create policy "upwork_os_insert" on public.upwork_os_learning_recommendations for insert to authenticated with check (organization_id = current_org_id());
drop policy if exists "upwork_os_update" on public.upwork_os_learning_recommendations;
create policy "upwork_os_update" on public.upwork_os_learning_recommendations for update to authenticated using (organization_id = current_org_id()) with check (organization_id = current_org_id());
drop policy if exists "upwork_os_delete" on public.upwork_os_learning_recommendations;
create policy "upwork_os_delete" on public.upwork_os_learning_recommendations for delete to authenticated using (organization_id = current_org_id());

commit;
