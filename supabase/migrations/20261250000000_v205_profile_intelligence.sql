-- RELAY V20.5 — profile intelligence consistency and version-aware matching.
--
-- The professional dossier is the authority for matching. A material change to
-- it must invalidate the derived AI context and every cached job match, so a
-- recommendation can never be computed from a stale dossier.
--
-- `profiles.revision` is the invalidation stamp. It is bumped by the canonical
-- profile writers (manual edit, CV replacement, enrichment apply, optimization
-- apply). `job_matches.profile_revision` records which revision produced the
-- cached score; a mismatch recomputes.
--
-- `positioning_by_channel` keeps channel-specific positioning alongside the
-- profile-level `positioning` without replacing it.

alter table profiles add column if not exists revision integer not null default 1;
alter table profiles add column if not exists positioning_by_channel jsonb not null default '{}'::jsonb;
alter table profiles add column if not exists ai_context_generated_at timestamptz;
alter table profiles add column if not exists ai_context_revision integer;

create index if not exists profiles_revision_idx on profiles (organization_id, id, revision);

alter table job_matches add column if not exists profile_revision integer;
alter table job_matches add column if not exists profile_updated_at timestamptz;

create index if not exists job_matches_profile_revision_idx
  on job_matches (organization_id, profile_id, profile_revision);

-- RLS: the existing profiles update policy already covers the new columns for
-- the owning rep and admins. job_matches policies are column-agnostic.
