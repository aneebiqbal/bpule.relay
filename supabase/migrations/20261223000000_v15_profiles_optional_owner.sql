-- V15 profiles: a professional sending profile can exist before an operator
-- is assigned. `profiles.rep_id` is the legacy record owner; ownership of
-- record is now derived canonically from identity_assignments / profile_coverage
-- (see src/lib/profiles/canonical.ts). Making it optional lets the compact
-- create form save a profile with no primary operator.
alter table profiles alter column rep_id drop not null;

comment on column profiles.rep_id is 'Legacy record owner. Nullable: a profile may exist before any operator is assigned; the canonical primary is derived from seats.';
