-- ============================================================================
-- Upwork application lifecycle timestamps were never persisted.
--
-- The canonical PATCH route moves first_reply_at / interview_at / won_at /
-- lost_at on upwork_applications, but the table only carried SELECT and
-- INSERT policies. Under RLS the UPDATE matched zero rows and silently
-- succeeded, so a recorded client reply or interview never reached the row.
--
-- Additive: one UPDATE policy, mirroring the canonical current_org_id()
-- predicate used by every other Upwork table. No row is changed.
-- ============================================================================

begin;

drop policy if exists "ua_update" on public.upwork_applications;
create policy "ua_update" on public.upwork_applications
  for update to authenticated
  using (organization_id = current_org_id())
  with check (organization_id = current_org_id());

commit;
