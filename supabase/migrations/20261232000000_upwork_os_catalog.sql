-- ============================================================================
-- Upwork OS — Project Catalog preparation drafts.
--
-- A draft is a human-edited, versioned proposal for a catalog listing. Relay
-- never publishes to Upwork; approval is internal and the external apply date
-- is recorded only by a human.
-- ============================================================================

begin;

create table if not exists upwork_os_catalog_projects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  profile_id uuid not null references profiles(id) on delete cascade,
  source_key text not null,
  version integer not null default 1,
  title text not null,
  description text not null,
  category text,
  skills jsonb not null default '[]'::jsonb,
  tags jsonb not null default '[]'::jsonb,
  packages jsonb not null default '[]'::jsonb,
  client_requirements jsonb not null default '[]'::jsonb,
  faqs jsonb not null default '[]'::jsonb,
  evidence jsonb not null default '[]'::jsonb,
  cover_brief text,
  missing jsonb not null default '[]'::jsonb,
  status text not null default 'draft' check (status in ('draft','in_review','approved')),
  applied_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (profile_id, source_key, version)
);
create index if not exists upwork_os_catalog_projects_org_idx on upwork_os_catalog_projects (organization_id, profile_id, created_at desc);

alter table public.upwork_os_catalog_projects enable row level security;
drop policy if exists "upwork_os_select" on public.upwork_os_catalog_projects;
create policy "upwork_os_select" on public.upwork_os_catalog_projects for select to authenticated using (organization_id = current_org_id());
drop policy if exists "upwork_os_insert" on public.upwork_os_catalog_projects;
create policy "upwork_os_insert" on public.upwork_os_catalog_projects for insert to authenticated with check (organization_id = current_org_id());
drop policy if exists "upwork_os_update" on public.upwork_os_catalog_projects;
create policy "upwork_os_update" on public.upwork_os_catalog_projects for update to authenticated using (organization_id = current_org_id()) with check (organization_id = current_org_id());
drop policy if exists "upwork_os_delete" on public.upwork_os_catalog_projects;
create policy "upwork_os_delete" on public.upwork_os_catalog_projects for delete to authenticated using (organization_id = current_org_id());

commit;
