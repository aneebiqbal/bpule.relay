-- RELAY V20.4 — Profile 360 optimization workspace.
--
-- One row per assigned profile-field improvement. The canonical professional
-- dossier (`profiles` + its experience/proof tables) is the source of truth for
-- `current_value`; a proposal never rewrites the dossier until a human confirms
-- it was actually applied on the platform.
--
-- Version history is append-only: every content or state change inserts a
-- `profile_optimization_versions` row, so a rejection and its revision are both
-- auditable.

create table if not exists profile_optimization_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  -- The professional identity being optimized (canonical person profile).
  profile_id uuid not null references profiles(id) on delete cascade,
  -- The channel this optimization targets. Null means the profile as a whole.
  channel_id uuid references execution_channels(id) on delete set null,
  revenue_identity_id uuid references revenue_identities(id) on delete set null,
  field_key text not null,
  field_label text not null,
  current_value text,
  proposed_value text,
  evidence text,
  rep_id uuid not null references reps(id) on delete cascade,
  status text not null default 'ASSIGNED'
    check (status in ('ASSIGNED','IN_PROGRESS','PREPARED','REVIEW','APPROVED','APPLIED','REJECTED')),
  -- 'manual' | 'ai_suggestion'. An AI suggestion is never reported as applied.
  source text not null default 'manual' check (source in ('manual','ai_suggestion')),
  rejection_reason text,
  approved_by uuid references reps(id) on delete set null,
  approved_at timestamptz,
  applied_by uuid references reps(id) on delete set null,
  applied_at timestamptz,
  revision integer not null default 1,
  created_by uuid references reps(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint poi_approval_order check (approved_at is null or approved_by is not null),
  constraint poi_application_order check (applied_at is null or (approved_at is not null and applied_by is not null))
);

create index if not exists poi_org_rep_idx on profile_optimization_items (organization_id, rep_id, status);
create index if not exists poi_org_profile_idx on profile_optimization_items (organization_id, profile_id);
create index if not exists poi_identity_idx on profile_optimization_items (revenue_identity_id);

alter table profile_optimization_items enable row level security;

drop policy if exists "poi_select" on profile_optimization_items;
create policy "poi_select" on profile_optimization_items
  for select to authenticated using (organization_id = current_org_id());

drop policy if exists "poi_insert" on profile_optimization_items;
create policy "poi_insert" on profile_optimization_items
  for insert to authenticated with check (organization_id = current_org_id() and is_org_admin());

drop policy if exists "poi_update" on profile_optimization_items;
create policy "poi_update" on profile_optimization_items
  for update to authenticated
  using (organization_id = current_org_id())
  with check (organization_id = current_org_id());

drop policy if exists "poi_delete" on profile_optimization_items;
create policy "poi_delete" on profile_optimization_items
  for delete to authenticated using (organization_id = current_org_id() and is_org_admin());

create table if not exists profile_optimization_versions (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references profile_optimization_items(id) on delete cascade,
  organization_id uuid not null,
  version integer not null,
  field_key text not null,
  field_label text not null,
  current_value text,
  proposed_value text,
  evidence text,
  status text not null,
  rep_id uuid,
  source text not null,
  rejection_reason text,
  actor_id uuid,
  created_at timestamptz not null default now()
);

create unique index if not exists poi_versions_item_version_uniq
  on profile_optimization_versions (item_id, version);
create index if not exists poi_versions_org_idx on profile_optimization_versions (organization_id, item_id);

alter table profile_optimization_versions enable row level security;

drop policy if exists "pov_select" on profile_optimization_versions;
create policy "pov_select" on profile_optimization_versions
  for select to authenticated using (organization_id = current_org_id());

comment on table profile_optimization_items is
  'Assigned profile-field improvements. The dossier supplies current_value; APPLIED is a human confirmation, never an automatic write.';
comment on table profile_optimization_versions is
  'Append-only history for a profile optimization item, one row per content or state change.';
