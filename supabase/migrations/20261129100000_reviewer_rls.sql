-- An assigned reviewer must be able to READ the draft they are reviewing.
--
-- `content_drafts` already had org-scoped SELECT, but its USING clause only
-- allowed the persona's owner or an organization admin. A MANAGER or MEMBER
-- reviewer was therefore RLS-blocked from opening an assigned draft, so the
-- approval half of the state machine could never run for the roles it was
-- designed for. Write access is deliberately NOT granted here: a reviewer can
-- record a decision through the review route, not edit the caption.
drop policy if exists content_drafts_reviewer_select on content_drafts;
create policy content_drafts_reviewer_select on content_drafts
  for select
  using (
    organization_id = current_org_id()
    and reviewer_id = current_rep_id()
  );

comment on policy content_drafts_reviewer_select on content_drafts is
  'Assigned reviewer read access; writes remain owner/admin only.';
