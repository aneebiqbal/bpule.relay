-- ============================================================================
-- Upwork OS — preserve the proposal version and approach actually used.
--
-- The canonical proposal version does not store the communication approach the
-- rep selected, so acquisition learning cannot compare approaches. Add the two
-- fields to the OS-owned submission record; no canonical table is altered.
-- ============================================================================

begin;

alter table public.upwork_os_submission_profiles
  add column if not exists proposal_version_id uuid,
  add column if not exists proposal_approach text;

commit;
