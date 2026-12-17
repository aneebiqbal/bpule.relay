-- RELAY V20.4 — Fiverr gig and Contra opportunity preparation.
--
-- Both platforms are manual: neither offers a public write API. What Relay can
-- do honestly is prepare the material, route it through a human approval, and
-- record the confirmation and the commercial outcome. Nothing here publishes
-- anything.

create table if not exists marketplace_preparations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  channel_id uuid references execution_channels(id) on delete set null,
  profile_id uuid references profiles(id) on delete cascade,
  rep_id uuid not null references reps(id) on delete cascade,
  kind text not null check (kind in ('fiverr_gig','contra_opportunity')),
  title text not null,
  payload jsonb not null default '{}'::jsonb,
  portfolio_evidence jsonb not null default '[]'::jsonb,
  status text not null default 'draft'
    check (status in ('draft','prepared','review','approved','applied','rejected')),
  rejection_reason text,
  approved_by uuid references reps(id) on delete set null,
  approved_at timestamptz,
  applied_by uuid references reps(id) on delete set null,
  applied_at timestamptz,
  outcome jsonb,
  created_by uuid references reps(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint mp_application_order check (applied_at is null or (approved_at is not null and applied_by is not null))
);

create index if not exists mp_org_kind_idx on marketplace_preparations (organization_id, kind, status);
create index if not exists mp_org_rep_idx on marketplace_preparations (organization_id, rep_id);

alter table marketplace_preparations enable row level security;

drop policy if exists "mp_select" on marketplace_preparations;
create policy "mp_select" on marketplace_preparations
  for select to authenticated using (organization_id = current_org_id());

drop policy if exists "mp_insert" on marketplace_preparations;
create policy "mp_insert" on marketplace_preparations
  for insert to authenticated with check (organization_id = current_org_id() and is_org_admin());

drop policy if exists "mp_update" on marketplace_preparations;
create policy "mp_update" on marketplace_preparations
  for update to authenticated
  using (organization_id = current_org_id())
  with check (organization_id = current_org_id());

comment on table marketplace_preparations is
  'Manual Fiverr gig and Contra opportunity preparation. APPLIED is a human confirmation; Relay never publishes externally.';
