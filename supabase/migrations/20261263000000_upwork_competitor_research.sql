-- ============================================================================
-- Upwork OS — competitor research.
--
-- Authorized manual capture of a competitor's PUBLIC profile facts. Relay
-- never scrapes Upwork, never copies a competitor's description, and never
-- fabricates an equivalent engagement. Every row is a dated observation with
-- its supporting evidence; comparison output is derived from these facts only.
-- ============================================================================

begin;

create table if not exists upwork_os_competitor_research (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  -- The assigned professional profile this research is compared against.
  profile_id uuid references profiles(id) on delete set null,
  competitor_name text not null,
  profile_url text,
  positioning text,
  services jsonb not null default '[]'::jsonb,
  public_pricing jsonb not null default '[]'::jsonb,
  portfolio_observations text,
  catalog_observations text,
  evidence text,
  research_date timestamptz not null default now(),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists upwork_os_competitor_research_org_idx
  on upwork_os_competitor_research (organization_id, profile_id, research_date desc);

alter table public.upwork_os_competitor_research enable row level security;
drop policy if exists "upwork_os_select" on public.upwork_os_competitor_research;
create policy "upwork_os_select" on public.upwork_os_competitor_research for select to authenticated using (organization_id = current_org_id());
drop policy if exists "upwork_os_insert" on public.upwork_os_competitor_research;
create policy "upwork_os_insert" on public.upwork_os_competitor_research for insert to authenticated with check (organization_id = current_org_id());
drop policy if exists "upwork_os_update" on public.upwork_os_competitor_research;
create policy "upwork_os_update" on public.upwork_os_competitor_research for update to authenticated using (organization_id = current_org_id()) with check (organization_id = current_org_id());
drop policy if exists "upwork_os_delete" on public.upwork_os_competitor_research;
create policy "upwork_os_delete" on public.upwork_os_competitor_research for delete to authenticated using (organization_id = current_org_id());

commit;
