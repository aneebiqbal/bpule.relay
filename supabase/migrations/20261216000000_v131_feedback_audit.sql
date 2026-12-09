-- ============================================================================
-- V13.1: immutable feedback review history.
--
-- `message_feedback` holds ONE mutable row per message and its V13 update
-- policy lets any same-org authenticated member rewrite status / approved_text
-- / coaching_note / reviewed_by. A second or retried review therefore silently
-- overwrites the first: there is no record of what was approved, by whom, or
-- when. This table keeps every review transition as an append-only event so the
-- history cannot be erased even though the latest-state row can still change.
--
-- Existing audit infrastructure was evaluated before adding a table:
--   * accountability_audit_log / activity_log are readable only by admins or
--     the acting rep, so a manager could not read their team's review history.
--   * action_events ties reads to the acting rep (`can_see_rep(actor_id)`) and
--     its action_type CHECK is execution-specific; a review event authored by
--     the reviewer would be invisible to the rep the review is about.
-- `content_draft_review_events` is the established org-readable review-event
-- pattern in this schema and is mirrored here.
--
-- Additive only. Append-only: insert + select policies, never update/delete.
-- ============================================================================

create table if not exists message_feedback_reviews (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  feedback_id uuid not null references message_feedback(id) on delete cascade,
  action text not null check (action in ('APPROVED', 'DISMISSED')),
  approved_text text check (approved_text is null or char_length(approved_text) between 1 and 4000),
  coaching_note text check (coaching_note is null or char_length(coaching_note) between 1 and 2000),
  actor_id uuid references reps(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists message_feedback_reviews_org_feedback_idx
  on message_feedback_reviews (organization_id, feedback_id, created_at desc);

alter table message_feedback_reviews enable row level security;

drop policy if exists message_feedback_reviews_select on message_feedback_reviews;
create policy message_feedback_reviews_select on message_feedback_reviews for select
  to authenticated using (organization_id = current_org_id());

-- Attribution is non-forgeable: a reviewer can only write an event as themselves.
drop policy if exists message_feedback_reviews_insert on message_feedback_reviews;
create policy message_feedback_reviews_insert on message_feedback_reviews for insert
  to authenticated with check (
    organization_id = current_org_id()
    and actor_id = current_rep_id()
  );

comment on table message_feedback_reviews is
  'Append-only manager review history for message_feedback: one row per APPROVED/DISMISSED transition. The mutable message_feedback row keeps only the latest state; this table keeps all of them.';
comment on column message_feedback_reviews.actor_id is
  'The manager who performed the review. RLS requires it to equal current_rep_id().';
