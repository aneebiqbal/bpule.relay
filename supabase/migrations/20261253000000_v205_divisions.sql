-- V20.5 — organizational divisions.
--
-- A division is an owner-configured classification (Pulse Growth, Business
-- Development, Product, Operations, …). It is separate from a person's
-- professional identity, channel responsibility, employment role or permission
-- role. No row here implies access; it is a filtering/classification label.

create table if not exists organization_divisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  archived boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists org_divisions_org_name_idx
  on organization_divisions (organization_id, name);

alter table reps add column if not exists division_id uuid
  references organization_divisions(id) on delete set null;

create index if not exists reps_division_idx on reps (organization_id, division_id);

alter table organization_divisions enable row level security;

drop policy if exists "odiv_select" on organization_divisions;
create policy "odiv_select" on organization_divisions
  for select to authenticated using (organization_id = current_org_id());

drop policy if exists "odiv_insert" on organization_divisions;
create policy "odiv_insert" on organization_divisions
  for insert to authenticated
  with check (organization_id = current_org_id() and is_org_manager_or_above());

drop policy if exists "odiv_update" on organization_divisions;
create policy "odiv_update" on organization_divisions
  for update to authenticated
  using (organization_id = current_org_id() and is_org_manager_or_above())
  with check (organization_id = current_org_id());

drop policy if exists "odiv_delete" on organization_divisions;
create policy "odiv_delete" on organization_divisions
  for delete to authenticated
  using (organization_id = current_org_id() and is_org_manager_or_above());
