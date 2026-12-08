-- Per-channel responsibility seats.
--
-- A sender profile can carry several channel identities (LinkedIn, Upwork,
-- Email, ...). Assignment used to be profile-wide, so staffing one channel
-- staffed every channel on the profile. The seat now lives on the channel:
-- `identity_assignments.role` records PRIMARY / OPERATOR / BACKUP per identity.
--
-- `profile_coverage` stays as the legacy profile-level chain. Existing rows are
-- untouched and remain the fallback for any channel that has no explicit seat,
-- so a profile assigned before this change keeps its current owner.

alter table public.identity_assignments
  add column if not exists role text,
  add column if not exists priority int not null default 1,
  add column if not exists updated_at timestamptz not null default now();

alter table public.identity_assignments drop constraint if exists identity_assignments_role_check;
alter table public.identity_assignments add constraint identity_assignments_role_check
  check (role is null or role in ('PRIMARY', 'OPERATOR', 'BACKUP'));

create index if not exists ia_channel_seat_idx
  on public.identity_assignments (organization_id, revenue_identity_id)
  where role is not null;

comment on column public.identity_assignments.role is
  'Per-channel responsibility seat. NULL is a legacy eligibility-only row; the chain then comes from profile_coverage.';
