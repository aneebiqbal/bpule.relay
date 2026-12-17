-- RELAY V16 — dated target overrides (pauses / one-day exceptions).
--
-- Why a new table:
--   `daily_target_plans.target_count` is NOT NULL CHECK (target_count > 0), so
--   a pause ("no expectation today") cannot be a plan row, and a one-day
--   exception cannot replace the effective plan without rewriting history.
--   `TargetOverride` (src/lib/targets/schedule.ts) is therefore a dated intent,
--   never a second requirement: it layers on top of the effective plan and is
--   resolved by `resolveLaneSchedule`.
--
-- Holidays and employee leave deliberately do NOT live here:
--   * holidays are organization-wide non-working days, already durable on
--     `organizations.holidays` (`{ date, label }`);
--   * leave is per-rep and already durable in `rep_availability`
--     (state ON_LEAVE / UNAVAILABLE with effective_from/effective_until).
--   Neither needs a second store.
--
-- One row covers [effective_from, effective_until]. Equal ends mean one day;
-- NULL `effective_until` means open-ended. `target_count` NULL is a PAUSE;
-- a positive integer is a one-day exception. A pause never rewrites a
-- completed day and never mutates `daily_accountability`.

create table if not exists schedule_overrides (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  revenue_identity_id uuid not null references revenue_identities(id) on delete cascade,
  activity_type text not null,
  effective_from date not null,
  effective_until date,
  target_count integer check (target_count is null or target_count > 0),
  reason text,
  created_by uuid references reps(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint so_window_order check (effective_until is null or effective_until >= effective_from)
);

-- The editor replaces a lane's overrides as a set, so one start date per lane.
create unique index if not exists so_lane_day_uniq
  on schedule_overrides (organization_id, revenue_identity_id, activity_type, effective_from);

-- The canonical read window: every override that can touch a business date.
create index if not exists so_org_identity_effective_idx
  on schedule_overrides (organization_id, revenue_identity_id, effective_from);

alter table schedule_overrides enable row level security;

-- Same authority shape as daily_target_plans: admins write, a covered operator
-- reads. A rep never sees another organization's schedule.
drop policy if exists "so_select" on schedule_overrides;
create policy "so_select" on schedule_overrides
  for select to authenticated using (
    organization_id = current_org_id()
    and (
      is_org_admin()
      or exists (
        select 1 from identity_assignments ia
        where ia.organization_id = schedule_overrides.organization_id
          and ia.revenue_identity_id = schedule_overrides.revenue_identity_id
          and ia.rep_id = current_rep_id()
          and ia.role in ('PRIMARY', 'OPERATOR')
      )
      or exists (
        select 1 from profile_coverage pc
        join revenue_identities ri on ri.profile_id = pc.profile_id
        where ri.id = schedule_overrides.revenue_identity_id
          and pc.rep_id = current_rep_id()
          and pc.active
      )
    )
  );

drop policy if exists "so_insert" on schedule_overrides;
create policy "so_insert" on schedule_overrides
  for insert to authenticated with check (organization_id = current_org_id() and is_org_admin());

drop policy if exists "so_update" on schedule_overrides;
create policy "so_update" on schedule_overrides
  for update to authenticated
  using (organization_id = current_org_id() and is_org_admin())
  with check (organization_id = current_org_id() and is_org_admin());

drop policy if exists "so_delete" on schedule_overrides;
create policy "so_delete" on schedule_overrides
  for delete to authenticated using (organization_id = current_org_id() and is_org_admin());

comment on table schedule_overrides is
  'Dated target intents for one channel lane: target_count NULL pauses the lane, a positive count is a one-day exception. Resolved on top of daily_target_plans; never a second requirement and never a rewrite of daily_accountability.';
