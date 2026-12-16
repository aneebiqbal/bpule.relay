-- Seat authority for target reads.
--
-- The canonical responsibility writer (`saveResponsibilityChain`) seats
-- PRIMARY / OPERATOR in `identity_assignments`. `profile_coverage` is the
-- legacy seat table and is no longer written for new assignments. The target
-- and allocation read policies still required a `profile_coverage` row, so a
-- rep newly assigned through Work Setup could see the profile but never the
-- requirement or their allocation — Today showed "No target" for work the
-- owner had assigned, and Team's per-channel figure had no rep-side counterpart.
--
-- Accept either seat authority. Legacy `profile_coverage` rows keep working;
-- canonical `identity_assignments` seats grant exactly the same read scope.

drop policy if exists "dtp_select" on daily_target_plans;
create policy "dtp_select" on daily_target_plans
  for select to authenticated using (
    organization_id = current_org_id()
    and (
      is_org_admin()
      or can_manage_identity_targets(revenue_identity_id)
      or exists (
        select 1 from identity_assignments ia
        where ia.organization_id = daily_target_plans.organization_id
          and ia.revenue_identity_id = daily_target_plans.revenue_identity_id
          and ia.rep_id = current_rep_id()
          and ia.role in ('PRIMARY', 'OPERATOR')
      )
      or exists (
        select 1 from profile_coverage pc
        join revenue_identities ri on ri.profile_id = pc.profile_id
        where ri.id = daily_target_plans.revenue_identity_id
          and pc.rep_id = current_rep_id()
          and pc.active
      )
    )
  );

drop policy if exists "dpa_select" on daily_plan_allocations;
create policy "dpa_select" on daily_plan_allocations
  for select to authenticated using (
    organization_id = current_org_id()
    and (
      is_org_admin()
      or can_manage_rep_targets(rep_id)
      or exists (
        select 1 from daily_target_plans p
        join identity_assignments ia on ia.revenue_identity_id = p.revenue_identity_id
        where p.id = daily_plan_allocations.plan_id
          and p.organization_id = daily_plan_allocations.organization_id
          and ia.organization_id = daily_plan_allocations.organization_id
          and ia.rep_id = current_rep_id()
          and ia.role in ('PRIMARY', 'OPERATOR')
      )
      or exists (
        select 1 from daily_target_plans p
        join revenue_identities ri on ri.id = p.revenue_identity_id
        join profile_coverage pc on pc.profile_id = ri.profile_id
        where p.id = daily_plan_allocations.plan_id
          and pc.rep_id = current_rep_id()
          and pc.active
      )
    )
  );

-- A rep who works a profile must also read its schedule and dated overrides.
drop policy if exists "rs_select" on responsibility_schedules;
create policy "rs_select" on responsibility_schedules
  for select to authenticated using (
    organization_id = current_org_id()
    and (
      is_org_admin()
      or exists (
        select 1 from identity_assignments ia
        join revenue_identities ri on ri.id = ia.revenue_identity_id
        where ri.profile_id = responsibility_schedules.profile_id
          and ia.organization_id = responsibility_schedules.organization_id
          and ia.rep_id = current_rep_id()
          and ia.role in ('PRIMARY', 'OPERATOR')
      )
      or exists (
        select 1 from profile_coverage pc
        where pc.profile_id = responsibility_schedules.profile_id
          and pc.rep_id = current_rep_id()
          and pc.active
      )
    )
  );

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

