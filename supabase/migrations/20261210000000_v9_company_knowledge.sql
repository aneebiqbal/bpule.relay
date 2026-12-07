-- ============================================================================
-- V9: Canonical, editable, versioned company knowledge.
--
-- Replaces static company knowledge as the sole authority with per-tenant,
-- versioned entries. Published + unexpired entries are the only rows the
-- relationship engine may use (see src/lib/knowledge/service.ts); drafts and
-- archived versions are working state and never leak downstream.
--
-- One table of entry versions plus an append-only revision ledger. Additive
-- only. Every read/write is scoped by organization_id.
-- ============================================================================

create table if not exists company_knowledge_entries (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  key text not null,
  category text not null check (category in (
    'identity', 'positioning', 'ideal_customer', 'service', 'pricing',
    'capability', 'portfolio', 'case_study', 'achievement', 'product',
    'team', 'playbook', 'policy', 'claim'
  )),
  title text not null,
  body text not null,
  source text,
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  supersedes_id uuid references company_knowledge_entries(id),
  version integer not null default 1,
  approved_by uuid references reps(id),
  approved_at timestamptz,
  expires_at timestamptz,
  created_by uuid references reps(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, key, version)
);

create index if not exists company_knowledge_entries_org_status_idx
  on company_knowledge_entries (organization_id, status);
create index if not exists company_knowledge_entries_org_key_idx
  on company_knowledge_entries (organization_id, key);

create table if not exists company_knowledge_revisions (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references company_knowledge_entries(id) on delete cascade,
  organization_id uuid not null references organizations(id) on delete cascade,
  version integer not null,
  title text not null,
  body text not null,
  source text,
  change_note text,
  changed_by uuid references reps(id),
  created_at timestamptz not null default now()
);

create index if not exists company_knowledge_revisions_entry_idx
  on company_knowledge_revisions (entry_id, version);

-- ============================================================================
-- RLS — org members read; only that org's admin writes. The expressions mirror
-- the established facts/plays policy style exactly.
-- ============================================================================

alter table company_knowledge_entries enable row level security;
alter table company_knowledge_revisions enable row level security;

drop policy if exists company_knowledge_entries_select on company_knowledge_entries;
create policy company_knowledge_entries_select on company_knowledge_entries
  for select to authenticated
  using (
    organization_id = (select organization_id from reps where id = public.current_rep_id())
    or public.is_admin()
  );

drop policy if exists company_knowledge_entries_insert on company_knowledge_entries;
create policy company_knowledge_entries_insert on company_knowledge_entries
  for insert to authenticated
  with check (
    organization_id = (select organization_id from reps where id = public.current_rep_id())
    and public.is_admin()
  );

drop policy if exists company_knowledge_entries_update on company_knowledge_entries;
create policy company_knowledge_entries_update on company_knowledge_entries
  for update to authenticated
  using (
    organization_id = (select organization_id from reps where id = public.current_rep_id())
    and public.is_admin()
  )
  with check (
    organization_id = (select organization_id from reps where id = public.current_rep_id())
    and public.is_admin()
  );

drop policy if exists company_knowledge_entries_delete on company_knowledge_entries;
create policy company_knowledge_entries_delete on company_knowledge_entries
  for delete to authenticated
  using (
    organization_id = (select organization_id from reps where id = public.current_rep_id())
    and public.is_admin()
  );

drop policy if exists company_knowledge_revisions_select on company_knowledge_revisions;
create policy company_knowledge_revisions_select on company_knowledge_revisions
  for select to authenticated
  using (
    organization_id = (select organization_id from reps where id = public.current_rep_id())
    or public.is_admin()
  );

drop policy if exists company_knowledge_revisions_insert on company_knowledge_revisions;
create policy company_knowledge_revisions_insert on company_knowledge_revisions
  for insert to authenticated
  with check (
    organization_id = (select organization_id from reps where id = public.current_rep_id())
    and public.is_admin()
  );

drop policy if exists company_knowledge_revisions_update on company_knowledge_revisions;
create policy company_knowledge_revisions_update on company_knowledge_revisions
  for update to authenticated
  using (
    organization_id = (select organization_id from reps where id = public.current_rep_id())
    and public.is_admin()
  )
  with check (
    organization_id = (select organization_id from reps where id = public.current_rep_id())
    and public.is_admin()
  );

drop policy if exists company_knowledge_revisions_delete on company_knowledge_revisions;
create policy company_knowledge_revisions_delete on company_knowledge_revisions
  for delete to authenticated
  using (
    organization_id = (select organization_id from reps where id = public.current_rep_id())
    and public.is_admin()
  );

comment on table company_knowledge_entries is
  'Versioned per-org company knowledge. Only published, unexpired entries are authoritative downstream.';
comment on table company_knowledge_revisions is
  'Append-only snapshot of every company knowledge version edit.';

-- ============================================================================
-- Seed: approved static content, published for every organization.
--
-- Idempotent: a key already present in any status is preserved, never
-- overwritten. Source tags the static file so an admin can see where it came
-- from. Keys match src/lib/knowledge/service.ts import candidates.
-- ============================================================================

insert into company_knowledge_entries
  (organization_id, key, category, title, body, source, status, version)
select
  o.id,
  v.key,
  v.category,
  v.title,
  v.body,
  'seed:company-knowledge.ts',
  'published',
  1
from organizations o
cross join (values
  ('capability:custom_software', 'capability', 'Custom software development',
   'We design and build web and mobile software products, including the products in this workspace.'),
  ('capability:product_operations', 'capability', 'Product operations tooling',
   'We build internal operating tools — Relay itself is our sales and work-management platform.'),
  ('capability:creator_tooling', 'capability', 'Creator research and production tooling',
   'We build Clipdesk, a creator-focused research and production platform.'),
  ('product:relay', 'product', 'Relay',
   'Operational sales and work-management platform with research, workflow and AI-assisted drafting.'),
  ('product:clipdesk', 'product', 'Clipdesk',
   'Creator-focused research and production platform.')
) as v(key, category, title, body)
where not exists (
  select 1 from company_knowledge_entries e
  where e.organization_id = o.id and e.key = v.key
);
