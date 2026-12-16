-- ============================================================================
-- Upwork OS — internal Connects budget controls.
--
-- Budgets are Relay-side accounting policy. Upwork provides no organizational
-- spend cap and Relay never purchases Connects or boosts proposals; these
-- controls warn, require approval and record authorized exceptions.
-- ============================================================================

begin;

alter table public.upwork_os_org_policy
  add column if not exists connects_warning_percent integer check (connects_warning_percent between 0 and 100),
  add column if not exists connects_weekly_budget integer,
  add column if not exists connects_approval_threshold integer;

-- Per-profile overrides for owners who allocate Connects unevenly.
create table if not exists upwork_os_profile_budgets (
  profile_id uuid primary key references profiles(id) on delete cascade,
  organization_id uuid not null references organizations(id) on delete cascade,
  daily_budget integer,
  weekly_budget integer,
  monthly_budget integer,
  updated_at timestamptz not null default now()
);
create index if not exists upwork_os_profile_budgets_org_idx on upwork_os_profile_budgets (organization_id);

-- An explicit, time-bounded approval to exceed an internal budget.
create table if not exists upwork_os_connects_exceptions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  profile_id uuid references profiles(id) on delete cascade,
  rep_id uuid references reps(id) on delete set null,
  reason text not null,
  amount integer,
  approved_by uuid references reps(id) on delete set null,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists upwork_os_connects_exceptions_org_idx on upwork_os_connects_exceptions (organization_id, created_at desc);

do $$
declare t text;
begin
  foreach t in array array['upwork_os_profile_budgets', 'upwork_os_connects_exceptions']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "upwork_os_select" on public.%I', t);
    execute format('create policy "upwork_os_select" on public.%I for select to authenticated using (organization_id = current_org_id())', t);
    execute format('drop policy if exists "upwork_os_insert" on public.%I', t);
    execute format('create policy "upwork_os_insert" on public.%I for insert to authenticated with check (organization_id = current_org_id())', t);
    execute format('drop policy if exists "upwork_os_update" on public.%I', t);
    execute format('create policy "upwork_os_update" on public.%I for update to authenticated using (organization_id = current_org_id()) with check (organization_id = current_org_id())', t);
    execute format('drop policy if exists "upwork_os_delete" on public.%I', t);
    execute format('create policy "upwork_os_delete" on public.%I for delete to authenticated using (organization_id = current_org_id())', t);
  end loop;
end
$$;

commit;
