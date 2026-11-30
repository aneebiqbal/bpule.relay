-- Draft collaboration (journey J3): reviewer assignment + approval sign-off.
--
-- Studio's `content_drafts.status` (draft/ready/posted/rejected) tracks the
-- post's publishing lifecycle. `review_status` is a SEPARATE axis tracking
-- whether a colleague signed off on the caption. The two are independent: a
-- draft can be `status='ready'` while `review_status='in_review'`.
--
-- All columns are additive and nullable/defaulted, so existing rows read as
-- "no reviewer, never submitted".

alter table content_drafts
  add column if not exists reviewer_id uuid references reps(id) on delete set null,
  add column if not exists review_status text not null default 'none'
    check (review_status in ('none', 'in_review', 'changes_requested', 'approved')),
  add column if not exists review_note text,
  add column if not exists submitted_for_review_at timestamptz,
  add column if not exists reviewed_at timestamptz;

create index if not exists content_drafts_reviewer_idx
  on content_drafts (reviewer_id);
create index if not exists content_drafts_review_status_idx
  on content_drafts (review_status);

comment on column content_drafts.review_status is
  'Colleague sign-off state (none/in_review/changes_requested/approved). Separate from the publishing status column.';
comment on column content_drafts.review_note is
  'Reviewer feedback captured when changes were last requested.';
comment on column content_drafts.submitted_for_review_at is
  'Last time the owner submitted or resubmitted for review.';
comment on column content_drafts.reviewed_at is
  'Last approve/request-changes decision.';

-- Append-only attribution trail: every assignment, submission and decision.
-- `actor_id` intentionally has no foreign key so a later rep deletion cannot
-- erase who acted; reviewer_id above is nullable because the assignment
-- itself is mutable.
create table if not exists content_draft_review_events (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  draft_id        uuid not null references content_drafts(id) on delete cascade,
  actor_id        uuid not null,
  action          text not null check (action in ('assign', 'submit', 'approve', 'request_changes')),
  note            text,
  created_at      timestamptz not null default now()
);

create index if not exists content_draft_review_events_draft_idx
  on content_draft_review_events (draft_id, created_at desc);
create index if not exists content_draft_review_events_org_idx
  on content_draft_review_events (organization_id);

alter table content_draft_review_events enable row level security;

-- Same org-scoped shape as content_drafts / content_draft_revisions: rows of
-- another organization are invisible and unwritable by construction.
--
-- The trail is append-only: SELECT + INSERT only. A FOR ALL policy would let any
-- same-org role rewrite or erase who assigned, submitted, approved or requested
-- changes, which is exactly the attribution the table exists to protect.
drop policy if exists content_draft_review_events_org on content_draft_review_events;
drop policy if exists content_draft_review_events_select on content_draft_review_events;
drop policy if exists content_draft_review_events_insert on content_draft_review_events;
create policy content_draft_review_events_select on content_draft_review_events
  for select using (
    organization_id = current_org_id()
  );
create policy content_draft_review_events_insert on content_draft_review_events
  for insert with check (
    organization_id = current_org_id()
  );

-- Revoke mutation privileges so the append-only contract holds even if a policy
-- is later widened. Idempotent.
do $$
declare
  role_name text;
begin
  foreach role_name in array array['authenticated', 'relay_app', 'service_role', 'relay_service'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke update, delete on content_draft_review_events from %I', role_name);
      execute format('grant select, insert on content_draft_review_events to %I', role_name);
    end if;
  end loop;
end
$$;

comment on table content_draft_review_events is
  'Append-only attribution trail for draft review: assignment, submission and decisions.';
