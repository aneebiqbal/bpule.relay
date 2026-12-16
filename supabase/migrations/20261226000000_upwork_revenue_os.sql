-- ============================================================================
-- Upwork Revenue OS — additive tables.
--
-- These tables are owned by the Upwork mission. They are additive: no existing
-- table is altered, renamed or dropped, and no historical row is touched.
-- Every table is organization-scoped and uses the canonical current_org_id()
-- RLS predicate, so a tenant can never read or write another tenant's rows.
--
-- Isolation: the local development database is shared, so the Revenue OS owns
-- a dedicated `upwork_os_` table namespace rather than a separate schema. The
-- namespace is the ownership boundary; the tables are never read by the core
-- Relay surfaces.
-- ============================================================================

begin;

-- Captured source versions. One canonical upwork_jobs row can be captured many
-- times; every capture is preserved so requirement/budget changes are visible.
create table if not exists upwork_os_captures (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  job_id uuid not null references upwork_jobs(id) on delete cascade,
  source_url text,
  source_key text not null,
  source_hash text not null,
  raw_input text,
  extracted_fields jsonb not null default '{}'::jsonb,
  extraction_version text,
  provider text,
  degraded boolean not null default false,
  captured_by uuid references reps(id) on delete set null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index if not exists upwork_os_captures_job_idx on upwork_os_captures (job_id);
create index if not exists upwork_os_captures_org_key_idx on upwork_os_captures (organization_id, source_key);
create index if not exists upwork_os_captures_last_seen_idx on upwork_os_captures (organization_id, last_seen_at desc);

-- Deliberate requalification of an older job. A stale job leaves the rapid
-- queue but is never deleted; this row is the authorized override that puts it
-- back for a bounded window.
create table if not exists upwork_os_freshness_overrides (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  job_id uuid not null references upwork_jobs(id) on delete cascade,
  rep_id uuid references reps(id) on delete set null,
  reason text not null,
  override_until timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists upwork_os_freshness_overrides_job_idx on upwork_os_freshness_overrides (job_id);
create index if not exists upwork_os_freshness_overrides_org_idx on upwork_os_freshness_overrides (organization_id, created_at desc);

-- Internal opportunity routing. Reuses the canonical assigned_tasks engine for
-- execution; this row is the commercial referral record and its review state.
create table if not exists upwork_os_referrals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  job_id uuid not null references upwork_jobs(id) on delete cascade,
  from_rep_id uuid references reps(id) on delete set null,
  to_profile_id uuid references profiles(id) on delete set null,
  to_rep_id uuid references reps(id) on delete set null,
  reason text not null,
  evidence jsonb not null default '{}'::jsonb,
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  status text not null default 'pending' check (status in ('pending','accepted','declined','clarification','prepared')),
  review_deadline timestamptz,
  response text,
  task_id uuid,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references reps(id) on delete set null
);
create index if not exists upwork_os_referrals_org_idx on upwork_os_referrals (organization_id, created_at desc);
create index if not exists upwork_os_referrals_job_idx on upwork_os_referrals (job_id);
create index if not exists upwork_os_referrals_recipient_idx on upwork_os_referrals (organization_id, to_rep_id, status);

-- Versioned professional dossier for one real person's Upwork profile.
create table if not exists upwork_os_profile_dossiers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  profile_id uuid not null references profiles(id) on delete cascade,
  version integer not null,
  title text,
  overview text,
  skills jsonb not null default '[]'::jsonb,
  employment jsonb not null default '[]'::jsonb,
  portfolio jsonb not null default '[]'::jsonb,
  positioning jsonb not null default '{}'::jsonb,
  communication jsonb not null default '{}'::jsonb,
  sources jsonb not null default '[]'::jsonb,
  missing jsonb not null default '[]'::jsonb,
  review_status text not null default 'draft' check (review_status in ('draft','in_review','approved','superseded')),
  approved_at timestamptz,
  approved_by uuid references reps(id) on delete set null,
  created_at timestamptz not null default now(),
  superseded_at timestamptz,
  unique (profile_id, version)
);
create index if not exists upwork_os_profile_dossiers_org_idx on upwork_os_profile_dossiers (organization_id, profile_id);
create index if not exists upwork_os_profile_dossiers_current_idx on upwork_os_profile_dossiers (profile_id) where superseded_at is null;

-- A meaningful profile variant (title/overview/skills/rate/positioning) that a
-- proposal can be tied to. The externally applied date is recorded by a human.
create table if not exists upwork_os_profile_variants (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  profile_id uuid not null references profiles(id) on delete cascade,
  dossier_version integer,
  title text,
  overview text,
  skills jsonb not null default '[]'::jsonb,
  rate numeric,
  positioning text,
  proposal_style text,
  effective_from timestamptz,
  approved_by uuid references reps(id) on delete set null,
  approved_at timestamptz,
  applied_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists upwork_os_profile_variants_profile_idx on upwork_os_profile_variants (profile_id, created_at desc);

-- Observed market demand aggregated from captured jobs. Counts are captured-job
-- frequencies, never claimed Upwork search volume.
create table if not exists upwork_os_market_demand (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  day date not null,
  dimension text not null check (dimension in ('skill','title','industry','role','engagement','experience')),
  key text not null,
  count integer not null default 0,
  unique (organization_id, day, dimension, key)
);
create index if not exists upwork_os_market_demand_org_idx on upwork_os_market_demand (organization_id, day desc, dimension);

-- Actual confirmed Connects expenditure. Generated or copied proposals are
-- never written here.
create table if not exists upwork_os_connects_ledger (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  profile_id uuid references profiles(id) on delete set null,
  rep_id uuid references reps(id) on delete set null,
  application_id uuid,
  connects integer not null default 0 check (connects >= 0),
  boost integer not null default 0 check (boost >= 0),
  source text not null default 'confirmed',
  recorded_at timestamptz not null default now()
);
create index if not exists upwork_os_connects_ledger_org_idx on upwork_os_connects_ledger (organization_id, recorded_at desc);
create index if not exists upwork_os_connects_ledger_profile_idx on upwork_os_connects_ledger (organization_id, profile_id);

-- Conversation context that survives reload: agreed requirements, unresolved
-- questions and promises. Messages themselves stay in the canonical
-- upwork_messages table.
create table if not exists upwork_os_conversations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  job_id uuid not null unique references upwork_jobs(id) on delete cascade,
  relationship_state text not null default 'applied' check (relationship_state in ('applied','needs_reply','interview','waiting_on_client','offer','negotiation','won','lost','closed')),
  agreed_requirements jsonb not null default '[]'::jsonb,
  unresolved_questions jsonb not null default '[]'::jsonb,
  promises jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);
create index if not exists upwork_os_conversations_org_idx on upwork_os_conversations (organization_id, updated_at desc);

-- Commercial outcome and revenue record. A contract is only recorded after a
-- human confirms it; revenue fields are explicitly agreed/invoiced/collected.
create table if not exists upwork_os_outcomes (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  job_id uuid not null references upwork_jobs(id) on delete cascade,
  application_id uuid,
  stage text not null check (stage in ('offer','negotiation','won','lost')),
  agreed_rate numeric,
  agreed_currency text default 'USD',
  agreed_scope text,
  milestones jsonb not null default '[]'::jsonb,
  confirmed_at timestamptz,
  revenue_agreed numeric,
  revenue_invoiced numeric,
  revenue_collected numeric,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists upwork_os_outcomes_org_idx on upwork_os_outcomes (organization_id, created_at desc);
create index if not exists upwork_os_outcomes_job_idx on upwork_os_outcomes (job_id);

-- Configurable company policy for the rapid-application workflow.
create table if not exists upwork_os_org_policy (
  organization_id uuid primary key references organizations(id) on delete cascade,
  freshness_enabled boolean not null default true,
  freshness_fresh_minutes integer not null default 10 check (freshness_fresh_minutes >= 0),
  freshness_priority_minutes integer not null default 25 check (freshness_priority_minutes >= 0),
  updated_at timestamptz not null default now()
);

-- RLS: every table is organization-scoped through the canonical predicate.
do $$
declare t text;
begin
  foreach t in array array[
    'upwork_os_captures',
    'upwork_os_freshness_overrides',
    'upwork_os_referrals',
    'upwork_os_profile_dossiers',
    'upwork_os_profile_variants',
    'upwork_os_market_demand',
    'upwork_os_connects_ledger',
    'upwork_os_conversations',
    'upwork_os_outcomes',
    'upwork_os_org_policy'
  ]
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
