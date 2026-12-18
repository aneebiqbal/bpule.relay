-- V20.5 — versioned professional AI context.
--
-- `profiles.ai_context` is generated, not approved. It must never silently
-- outlive the positioning it was derived from. These columns track the
-- revision and freshness of that derived context; the append-only version table
-- keeps every generation for audit.

alter table profiles
  add column if not exists ai_context_revision integer not null default 0,
  add column if not exists ai_context_freshness text not null default 'empty'
    check (ai_context_freshness in ('empty', 'fresh', 'stale')),
  add column if not exists ai_context_updated_at timestamptz,
  add column if not exists ai_context_source_revision text;

create table if not exists profile_ai_context_versions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  profile_id uuid not null references profiles(id) on delete cascade,
  revision integer not null,
  context jsonb not null default '{}'::jsonb,
  source_profile_revision text,
  source_evidence jsonb not null default '{}'::jsonb,
  freshness text not null check (freshness in ('fresh', 'stale')),
  approval_status text not null default 'approved' check (approval_status in ('approved', 'draft')),
  generated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (profile_id, revision)
);

create index if not exists pav_profile_idx on profile_ai_context_versions (organization_id, profile_id, revision desc);

alter table profile_ai_context_versions enable row level security;

drop policy if exists "pav_select" on profile_ai_context_versions;
create policy "pav_select" on profile_ai_context_versions
  for select to authenticated using (organization_id = current_org_id());

drop policy if exists "pav_insert" on profile_ai_context_versions;
create policy "pav_insert" on profile_ai_context_versions
  for insert to authenticated
  with check (organization_id = current_org_id() and is_org_admin());

drop policy if exists "pav_update" on profile_ai_context_versions;
create policy "pav_update" on profile_ai_context_versions
  for update to authenticated
  using (organization_id = current_org_id() and is_org_admin());

drop policy if exists "pav_delete" on profile_ai_context_versions;
create policy "pav_delete" on profile_ai_context_versions
  for delete to authenticated
  using (organization_id = current_org_id() and is_org_admin());
