-- ============================================================================
-- V9 Relay Brain — bounded learning loop.
--
-- Connects existing research jobs, relationship memory, the action policy and
-- organisational knowledge into one retrievable loop:
--
--   decision_history      append-only record of what the system decided and why
--   recommendation_feedback  rep disposition toward a shown recommendation
--   preference_updates    bounded, reversible preference proposals (never silent)
--   relay_daily_digest    idempotent per-day aggregation cache
--
-- Append-only by construction: no UPDATE/DELETE policy exists on
-- decision_history or recommendation_feedback, and a revert writes a NEW
-- preference_updates row instead of deleting the old one. RLS is
-- organisation-scoped; a rep may only insert rows that name themselves.
-- ============================================================================

-- ── Decision history ─────────────────────────────────────────────────────────
create table if not exists decision_history (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  subject_type text not null check (subject_type in (
    'lead', 'opportunity', 'dossier', 'upwork_job', 'message'
  )),
  subject_id text not null,
  decision text not null,
  rationale text,
  evidence jsonb not null default '[]'::jsonb,
  source text,
  actor_rep_id uuid references reps(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists decision_history_org_subject_idx
  on decision_history (organization_id, subject_type, subject_id);
create index if not exists decision_history_org_created_idx
  on decision_history (organization_id, created_at desc);

alter table decision_history enable row level security;

drop policy if exists decision_history_select on decision_history;
create policy decision_history_select on decision_history
  for select to authenticated
  using (organization_id = current_org_id());

drop policy if exists decision_history_insert on decision_history;
create policy decision_history_insert on decision_history
  for insert to authenticated
  with check (
    organization_id = current_org_id()
    and (actor_rep_id = current_rep_id() or public.is_org_admin())
  );

-- ── Recommendation feedback ──────────────────────────────────────────────────
create table if not exists recommendation_feedback (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  recommendation_key text not null,
  subject_type text check (subject_type in (
    'lead', 'opportunity', 'dossier', 'upwork_job', 'message'
  )),
  subject_id text,
  state text not null check (state in ('accepted', 'edited', 'dismissed', 'rejected')),
  before jsonb,
  after jsonb,
  note text,
  actor_rep_id uuid references reps(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists recommendation_feedback_org_key_idx
  on recommendation_feedback (organization_id, recommendation_key);
create index if not exists recommendation_feedback_org_subject_idx
  on recommendation_feedback (organization_id, subject_type, subject_id);
create index if not exists recommendation_feedback_org_created_idx
  on recommendation_feedback (organization_id, created_at desc);

alter table recommendation_feedback enable row level security;

drop policy if exists recommendation_feedback_select on recommendation_feedback;
create policy recommendation_feedback_select on recommendation_feedback
  for select to authenticated
  using (organization_id = current_org_id());

drop policy if exists recommendation_feedback_insert on recommendation_feedback;
create policy recommendation_feedback_insert on recommendation_feedback
  for insert to authenticated
  with check (
    organization_id = current_org_id()
    and (actor_rep_id = current_rep_id() or public.is_org_admin())
  );

-- ── Preference updates ───────────────────────────────────────────────────────
-- One row per proposal. previous_value is captured from the latest
-- un-reverted row, so the chain is reconstructable and a revert only ever
-- restores a value that was actually in effect.
create table if not exists preference_updates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  rep_id uuid not null references reps(id) on delete cascade,
  preference_key text not null,
  previous_value jsonb,
  new_value jsonb,
  reason text,
  source text not null default 'manual'
    check (source in ('feedback', 'outcome', 'manual', 'digest')),
  reversible boolean not null default true,
  reverted_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists preference_updates_org_rep_key_idx
  on preference_updates (organization_id, rep_id, preference_key);
create index if not exists preference_updates_org_key_idx
  on preference_updates (organization_id, preference_key);

alter table preference_updates enable row level security;

drop policy if exists preference_updates_select on preference_updates;
create policy preference_updates_select on preference_updates
  for select to authenticated
  using (organization_id = current_org_id());

drop policy if exists preference_updates_insert on preference_updates;
create policy preference_updates_insert on preference_updates
  for insert to authenticated
  with check (
    organization_id = current_org_id()
    and (rep_id = current_rep_id() or public.is_org_admin())
  );

-- Reverting marks reverted_at; only an org admin may do that, and the row is
-- never deleted. No DELETE policy exists on purpose.
drop policy if exists preference_updates_update on preference_updates;
create policy preference_updates_update on preference_updates
  for update to authenticated
  using (organization_id = current_org_id() and public.is_org_admin())
  with check (organization_id = current_org_id() and public.is_org_admin());

-- ── Daily digest cache ───────────────────────────────────────────────────────
-- One row per (org, day). The unique key makes the refresh idempotent: a
-- second run on the same day overwrites the cache row rather than appending.
create table if not exists relay_daily_digest (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  digest_date date not null,
  payload jsonb not null,
  created_at timestamptz not null default now(),
  unique (organization_id, digest_date)
);

alter table relay_daily_digest enable row level security;

drop policy if exists relay_daily_digest_select on relay_daily_digest;
create policy relay_daily_digest_select on relay_daily_digest
  for select to authenticated
  using (organization_id = current_org_id());

drop policy if exists relay_daily_digest_insert on relay_daily_digest;
create policy relay_daily_digest_insert on relay_daily_digest
  for insert to authenticated
  with check (organization_id = current_org_id());

drop policy if exists relay_daily_digest_update on relay_daily_digest;
create policy relay_daily_digest_update on relay_daily_digest
  for update to authenticated
  using (organization_id = current_org_id())
  with check (organization_id = current_org_id());

comment on table decision_history is
  'Append-only decision history. No update/delete policy: history is never rewritten.';
comment on table recommendation_feedback is
  'Rep disposition toward a shown recommendation. Rejected/dismissed rows are evidence, never an automatic policy change.';
comment on table preference_updates is
  'Bounded, reversible preference proposals. A revert appends a new row and stamps reverted_at on the old one.';
comment on table relay_daily_digest is
  'Idempotent per-day digest cache (one row per org per day).';
