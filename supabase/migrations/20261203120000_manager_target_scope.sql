-- ACCT-SEC — Manager target authorization must match the database.
--
-- The routes authorize `can(ctx, 'MANAGE_TEAM_TARGETS')`, and MANAGER is granted
-- that capability (20260923000000_organization_v2.sql). The write policies on
-- daily_target_plans / daily_plan_allocations required `is_org_admin()`, so a
-- manager's save was authorized by the application and then rejected by RLS —
-- the whole Work Setup request rolled back.
--
-- The fix is deliberately narrow: a manager may write a plan or an allocation
-- only for a rep they actively manage, never organization-wide. Admin/Owner are
-- unchanged, and a member still cannot write anything.
--
-- profile_coverage is intentionally NOT widened — its policy comment documents
-- backup configuration as an Admin/Owner action.

begin;

-- A manager may administer the targets of a rep they actively manage.
create or replace function public.can_manage_rep_targets(p_rep_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select is_org_admin()
      or (
        p_rep_id is not null
        and exists (
          select 1
            from team_memberships managed
            join team_memberships member
              on member.team_id = managed.team_id
             and member.active
             and member.membership_role = 'MEMBER'
            join teams t on t.id = managed.team_id and t.organization_id = current_org_id()
           where managed.person_id = current_rep_id()
             and managed.membership_role = 'MANAGER'
             and managed.active
             and member.person_id = p_rep_id
        )
      );
$$;

-- A manager may administer the plan of a channel identity whose seated reps they
-- manage. Admins are unaffected.
create or replace function public.can_manage_identity_targets(p_identity_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select is_org_admin()
      or (
        p_identity_id is not null
        and exists (
          select 1
            from revenue_identities ri
            join profile_coverage pc on pc.profile_id = ri.profile_id and pc.active
            join team_memberships member
              on member.person_id = pc.rep_id
             and member.active
             and member.membership_role = 'MEMBER'
            join team_memberships mine
              on mine.team_id = member.team_id
             and mine.active
             and mine.membership_role = 'MANAGER'
            join teams t on t.id = mine.team_id and t.organization_id = current_org_id()
           where ri.id = p_identity_id
             and mine.person_id = current_rep_id()
        )
      );
$$;

revoke all on function public.can_manage_rep_targets(uuid) from public;
revoke all on function public.can_manage_identity_targets(uuid) from public;
grant execute on function public.can_manage_rep_targets(uuid) to authenticated;
grant execute on function public.can_manage_identity_targets(uuid) to authenticated;

-- Reads follow the same scope: a manager must see the plan they are allowed to
-- administer, otherwise saving fails after the write is accepted.
drop policy if exists "dtp_select" on daily_target_plans;
create policy "dtp_select" on daily_target_plans
  for select to authenticated using (
    organization_id = current_org_id()
    and (
      is_org_admin()
      or can_manage_identity_targets(revenue_identity_id)
      or exists (
        select 1 from profile_coverage pc
        join revenue_identities ri on ri.profile_id = pc.profile_id
        where ri.id = daily_target_plans.revenue_identity_id
          and pc.rep_id = current_rep_id()
          and pc.active
      )
    )
  );

-- daily_target_plans
drop policy if exists "dtp_insert" on daily_target_plans;
create policy "dtp_insert" on daily_target_plans
  for insert to authenticated
  with check (organization_id = current_org_id() and (is_org_admin() or can_manage_identity_targets(revenue_identity_id)));

drop policy if exists "dtp_update" on daily_target_plans;
create policy "dtp_update" on daily_target_plans
  for update to authenticated
  using (organization_id = current_org_id() and (is_org_admin() or can_manage_identity_targets(revenue_identity_id)))
  with check (organization_id = current_org_id() and (is_org_admin() or can_manage_identity_targets(revenue_identity_id)));

drop policy if exists "dtp_delete" on daily_target_plans;
create policy "dtp_delete" on daily_target_plans
  for delete to authenticated
  using (organization_id = current_org_id() and (is_org_admin() or can_manage_identity_targets(revenue_identity_id)));

-- daily_plan_allocations
drop policy if exists "dpa_select" on daily_plan_allocations;
create policy "dpa_select" on daily_plan_allocations
  for select to authenticated using (
    organization_id = current_org_id()
    and (
      is_org_admin()
      or can_manage_rep_targets(rep_id)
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

drop policy if exists "dpa_insert" on daily_plan_allocations;
create policy "dpa_insert" on daily_plan_allocations
  for insert to authenticated
  with check (
    organization_id = current_org_id()
    and (is_org_admin() or can_manage_rep_targets(rep_id))
    and (is_org_admin() or can_manage_identity_targets(
      (select revenue_identity_id from daily_target_plans where id = plan_id)))
  );

drop policy if exists "dpa_update" on daily_plan_allocations;
create policy "dpa_update" on daily_plan_allocations
  for update to authenticated
  using (
    organization_id = current_org_id()
    and (is_org_admin() or can_manage_rep_targets(rep_id))
    and (is_org_admin() or can_manage_identity_targets(
      (select revenue_identity_id from daily_target_plans where id = plan_id)))
  )
  with check (
    organization_id = current_org_id()
    and (is_org_admin() or can_manage_rep_targets(rep_id))
    and (is_org_admin() or can_manage_identity_targets(
      (select revenue_identity_id from daily_target_plans where id = plan_id)))
  );

drop policy if exists "dpa_delete" on daily_plan_allocations;
create policy "dpa_delete" on daily_plan_allocations
  for delete to authenticated
  using (
    organization_id = current_org_id()
    and (is_org_admin() or can_manage_rep_targets(rep_id))
    and (is_org_admin() or can_manage_identity_targets(
      (select revenue_identity_id from daily_target_plans where id = plan_id)))
  );

commit;
