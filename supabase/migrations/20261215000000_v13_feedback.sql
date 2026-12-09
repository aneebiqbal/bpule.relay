-- ============================================================================
-- V13: Communication audit — rep weak-message flags + manager review.
--
-- A rep flags a generated/sent outbound message as weak with a short reason.
-- An authorized manager approves a better alternative and records concise
-- coaching feedback linked to that message and to the rep. One flag per
-- message: the unique key is the dedupe rule, so a retried flag never stacks.
--
-- Human preference and recorded business outcome are never conflated: the
-- flag itself is always HUMAN_PREFERENCE, and BUSINESS_OUTCOME is reserved for
-- the existing outcome-learning writer (src/lib/brain/outcomes.ts) when it is
-- wired to this table. The manager queue surfaces the lead's real outcome
-- separately (deriveBusinessOutcome in src/lib/relay/feedback.ts).
--
-- Additive only. Org-scoped RLS, append-only (no delete policy): a review is
-- an audit record, never something a rep can erase.
-- ============================================================================

create table if not exists message_feedback (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  message_id uuid not null references messages(id) on delete cascade,
  lead_id uuid not null references leads(id) on delete cascade,
  -- The rep the flag is about (the message owner). The flagger may be a
  -- manager acting on the rep's message, so this is not always created_by.
  rep_id uuid not null references reps(id) on delete cascade,
  signal_type text not null default 'HUMAN_PREFERENCE'
    check (signal_type in ('HUMAN_PREFERENCE', 'BUSINESS_OUTCOME')),
  reason text not null check (char_length(reason) between 1 and 280),
  status text not null default 'OPEN'
    check (status in ('OPEN', 'APPROVED', 'DISMISSED')),
  approved_text text check (approved_text is null or char_length(approved_text) between 1 and 4000),
  coaching_note text check (coaching_note is null or char_length(coaching_note) between 1 and 2000),
  reviewed_by uuid references reps(id) on delete set null,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  unique (organization_id, message_id)
);

create index if not exists message_feedback_org_status_idx
  on message_feedback (organization_id, status, created_at desc);
create index if not exists message_feedback_org_rep_idx
  on message_feedback (organization_id, rep_id);

alter table message_feedback enable row level security;

drop policy if exists message_feedback_select on message_feedback;
create policy message_feedback_select on message_feedback for select
  to authenticated using (organization_id = current_org_id());

drop policy if exists message_feedback_insert on message_feedback;
create policy message_feedback_insert on message_feedback for insert
  to authenticated with check (organization_id = current_org_id());

drop policy if exists message_feedback_update on message_feedback;
create policy message_feedback_update on message_feedback for update
  to authenticated using (organization_id = current_org_id())
  with check (organization_id = current_org_id());

comment on table message_feedback is
  'Communication audit: one rep weak-message flag per message, plus the manager''s approved alternative and coaching note. Human preference only — real won/lost outcomes live on leads/conversation_states and are surfaced separately.';
comment on column message_feedback.signal_type is
  'HUMAN_PREFERENCE = a rep/manager judgement. BUSINESS_OUTCOME = recorded won/lost/replied result written by the outcome-learning path. Never derive one from the other.';
comment on column message_feedback.approved_text is
  'Manager-approved replacement message. Null until a manager approves.';
comment on column message_feedback.coaching_note is
  'Concise manager coaching feedback linked to the rep. Opens one REVIEW task.';
