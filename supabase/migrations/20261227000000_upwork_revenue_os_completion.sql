-- ============================================================================
-- Upwork Revenue OS — completion pass (additive).
--
-- 1. Configurable internal Connects budgets on the existing policy row.
-- 2. The profile version a confirmed submission actually used. The canonical
--    upwork_applications row is never altered; this is the OS-owned record that
--    ties an application to a reviewable profile variant.
--
-- No existing table or row is changed; the only alteration adds nullable
-- columns to the OS-owned policy table.
-- ============================================================================

begin;

alter table public.upwork_os_org_policy
  add column if not exists connects_daily_budget integer,
  add column if not exists connects_monthly_budget integer;

-- One row per confirmed submission. Idempotent: a repeated confirmation never
-- creates a second association.
create table if not exists upwork_os_submission_profiles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  job_id uuid not null references upwork_jobs(id) on delete cascade,
  application_id uuid,
  profile_id uuid references profiles(id) on delete set null,
  profile_variant_id uuid references upwork_os_profile_variants(id) on delete set null,
  connects_spent integer,
  submitted_at timestamptz not null default now(),
  recorded_by uuid references reps(id) on delete set null,
  unique (application_id)
);
create index if not exists upwork_os_submission_profiles_org_idx on upwork_os_submission_profiles (organization_id, submitted_at desc);
create index if not exists upwork_os_submission_profiles_job_idx on upwork_os_submission_profiles (job_id);
create index if not exists upwork_os_submission_profiles_variant_idx on upwork_os_submission_profiles (profile_variant_id);

alter table public.upwork_os_submission_profiles enable row level security;
drop policy if exists "upwork_os_select" on public.upwork_os_submission_profiles;
create policy "upwork_os_select" on public.upwork_os_submission_profiles for select to authenticated using (organization_id = current_org_id());
drop policy if exists "upwork_os_insert" on public.upwork_os_submission_profiles;
create policy "upwork_os_insert" on public.upwork_os_submission_profiles for insert to authenticated with check (organization_id = current_org_id());
drop policy if exists "upwork_os_update" on public.upwork_os_submission_profiles;
create policy "upwork_os_update" on public.upwork_os_submission_profiles for update to authenticated using (organization_id = current_org_id()) with check (organization_id = current_org_id());
drop policy if exists "upwork_os_delete" on public.upwork_os_submission_profiles;
create policy "upwork_os_delete" on public.upwork_os_submission_profiles for delete to authenticated using (organization_id = current_org_id());

commit;
