-- RELAY V20.4 — manager write scope for the new admin-configuration tables.
--
-- The routes authorize `MANAGE_TEAM_TARGETS` / `MANAGE_REVENUE_IDENTITIES`,
-- and MANAGER holds both, but the write policies on `work_templates`,
-- `profile_optimization_items` and `marketplace_preparations` required
-- `is_org_admin()` (OWNER/ADMIN). A manager was therefore authorized by the
-- application and then silently blocked by RLS — a fail-closed but unusable
-- path. This adds the missing predicate and re-points those policies at it.

create or replace function public.is_org_manager_or_above() returns boolean
language sql stable security definer set search_path = public as
$$
  select coalesce((
    select o.role in ('OWNER', 'ADMIN', 'MANAGER')
    from reps r
    left join organization_roles o
      on o.person_id = r.id and o.organization_id = r.organization_id
    where r.auth_user_id = auth.uid()
    limit 1
  ), false);
$$;

revoke all on function public.is_org_manager_or_above() from public;
grant execute on function public.is_org_manager_or_above() to authenticated;

-- work_templates
drop policy if exists "wt_insert" on work_templates;
create policy "wt_insert" on work_templates
  for insert to authenticated
  with check (organization_id = current_org_id() and is_org_manager_or_above());

drop policy if exists "wt_update" on work_templates;
create policy "wt_update" on work_templates
  for update to authenticated
  using (organization_id = current_org_id() and is_org_manager_or_above())
  with check (organization_id = current_org_id() and is_org_manager_or_above());

drop policy if exists "wt_delete" on work_templates;
create policy "wt_delete" on work_templates
  for delete to authenticated
  using (organization_id = current_org_id() and is_org_manager_or_above());

-- profile_optimization_items
drop policy if exists "poi_insert" on profile_optimization_items;
create policy "poi_insert" on profile_optimization_items
  for insert to authenticated
  with check (organization_id = current_org_id() and is_org_manager_or_above());

drop policy if exists "poi_update" on profile_optimization_items;
create policy "poi_update" on profile_optimization_items
  for update to authenticated
  using (organization_id = current_org_id() and is_org_manager_or_above())
  with check (organization_id = current_org_id() and is_org_manager_or_above());

drop policy if exists "poi_delete" on profile_optimization_items;
create policy "poi_delete" on profile_optimization_items
  for delete to authenticated
  using (organization_id = current_org_id() and is_org_manager_or_above());

-- marketplace_preparations
drop policy if exists "mp_insert" on marketplace_preparations;
create policy "mp_insert" on marketplace_preparations
  for insert to authenticated
  with check (organization_id = current_org_id() and is_org_manager_or_above());

drop policy if exists "mp_update" on marketplace_preparations;
create policy "mp_update" on marketplace_preparations
  for update to authenticated
  using (organization_id = current_org_id() and is_org_manager_or_above())
  with check (organization_id = current_org_id() and is_org_manager_or_above());

comment on function public.is_org_manager_or_above() is
  'OWNER, ADMIN or MANAGER in the caller''s organization. Matches the route capability gate for the admin-configuration surfaces.';
