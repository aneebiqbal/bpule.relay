-- V15 Team workspace: a rep's roster active flag.
--
-- `reps` had no active state, so the Team workspace could not activate or
-- deactivate a person without deleting history or touching their auth account.
-- This is a roster-level flag only: it never revokes auth or org role, and it
-- is additive (default true) so every existing row stays visible.
alter table reps add column if not exists active boolean not null default true;

create index if not exists reps_org_active_idx on reps (organization_id, active) where active = true;
