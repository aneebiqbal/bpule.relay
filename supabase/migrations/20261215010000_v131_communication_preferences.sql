-- ============================================================================
-- V13.1: Communication-preference learning.
--
-- Advisory writing guidance only. A preference never grants permission,
-- overrides suppression, weakens factual grounding or changes identity policy;
-- the existing gates (brief permission, claim grounding, quality evaluation)
-- still run. One ACTIVE row per scope+category+preference; recording is
-- idempotent on source_feedback_id and on the natural key. Reversibility is
-- revoke, never delete: no delete policy, REVOKED rows are never retrieved.
--
-- Reuse: the source is message_feedback (V13 communication audit); the
-- authority for outcomes/responses stays on leads/conversation_states and the
-- existing revenue-intelligence writers. No second outcome table.
-- ============================================================================

create table if not exists communication_preferences (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  -- Sending-profile scope; null = org-wide.
  profile_id uuid references profiles(id) on delete cascade,
  channel text check (channel is null or channel in ('linkedin', 'upwork', 'email', 'inbound')),
  objective text,
  category text not null check (category in (
    'wrong_identity', 'wrong_company', 'generic', 'poor_relevance',
    'unsupported_claim', 'missed_opportunity', 'unnecessary_pitch',
    'incorrect_tone', 'excessive_length', 'incorrect_next_action'
  )),
  preference text not null check (char_length(preference) between 1 and 500),
  -- Audit link to the approved feedback that produced this preference.
  source_feedback_id uuid references message_feedback(id) on delete set null,
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'REVOKED')),
  created_by uuid not null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid,
  evidence jsonb
);

-- Dedupe rule: one ACTIVE preference per scope+category+preference. Postgres
-- treats NULLs as distinct, so org-wide rows are deduped in the service with a
-- null-safe match; this index is the race backstop for fully-specified scopes.
create unique index if not exists communication_preferences_active_key_idx
  on communication_preferences (organization_id, profile_id, channel, objective, category, preference)
  where status = 'ACTIVE';

create index if not exists communication_preferences_scope_idx
  on communication_preferences (organization_id, status, profile_id, channel, objective);

alter table communication_preferences enable row level security;

drop policy if exists communication_preferences_select on communication_preferences;
create policy communication_preferences_select on communication_preferences for select
  to authenticated using (organization_id = current_org_id());

drop policy if exists communication_preferences_insert on communication_preferences;
create policy communication_preferences_insert on communication_preferences for insert
  to authenticated with check (organization_id = current_org_id());

drop policy if exists communication_preferences_update on communication_preferences;
create policy communication_preferences_update on communication_preferences for update
  to authenticated using (organization_id = current_org_id())
  with check (organization_id = current_org_id());

-- No delete policy: revoke, do not delete.

comment on table communication_preferences is
  'Advisory communication writing guidance from approved feedback. Never a permission, suppression, grounding or identity authority — those gates still run.';
comment on column communication_preferences.source_feedback_id is
  'Audit link to message_feedback.id. Recording is idempotent on this value.';
comment on column communication_preferences.status is
  'ACTIVE rows are retrieved; REVOKED rows are retained for audit and never injected into a prompt.';
