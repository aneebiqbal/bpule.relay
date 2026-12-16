-- ============================================================================
-- Upwork OS — authorized agency attribution for a confirmed submission.
--
-- Distinguishes the actual applicant, the agency (when authorized), the
-- preparing rep and the assigned delivery professional. Relay never
-- impersonates a freelancer and never shares accounts; these fields record a
-- legitimate agency workflow for a human-operated submission.
-- ============================================================================

begin;

alter table public.upwork_os_submission_profiles
  add column if not exists applicant_profile_id uuid references profiles(id) on delete set null,
  add column if not exists preparer_rep_id uuid references reps(id) on delete set null,
  add column if not exists agency_name text,
  add column if not exists agency_authorized boolean not null default false,
  add column if not exists delivery_profile_id uuid references profiles(id) on delete set null,
  add column if not exists attribution_note text;

commit;
