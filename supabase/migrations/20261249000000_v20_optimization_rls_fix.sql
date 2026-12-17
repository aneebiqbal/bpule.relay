-- RELAY V20.4 — repair the optimization and preparation RLS.
--
-- Two defects from the first cut, both found by independent review against the
-- real `relay_app` role:
--
--   1. `profile_optimization_versions` had only a SELECT policy, so every
--      create and every transition was rejected by RLS and left the item row
--      changed with no history.
--   2. `poi_update` / `mp_update` required a manager, but the workflow
--      deliberately lets the ASSIGNED representative start, prepare, submit,
--      revise and apply. Those writes matched zero rows.
--
-- The fix lets the assigned representative write their own rows, and lets a
-- manager/admin write any row in the organization. Approval stays
-- manager-only in the application layer (and the approver may not be the
-- assignee).

-- 1. Version history is written by the assigned rep as well as a manager.
drop policy if exists "pov_insert" on profile_optimization_versions;
create policy "pov_insert" on profile_optimization_versions
  for insert to authenticated
  with check (
    organization_id = current_org_id()
    and (is_org_manager_or_above() or rep_id = current_rep_id())
  );

-- 2. The assignee may drive their own item and their own preparation.
drop policy if exists "poi_update" on profile_optimization_items;
create policy "poi_update" on profile_optimization_items
  for update to authenticated
  using (
    organization_id = current_org_id()
    and (is_org_manager_or_above() or rep_id = current_rep_id())
  )
  with check (
    organization_id = current_org_id()
    and (is_org_manager_or_above() or rep_id = current_rep_id())
  );

drop policy if exists "mp_update" on marketplace_preparations;
create policy "mp_update" on marketplace_preparations
  for update to authenticated
  using (
    organization_id = current_org_id()
    and (is_org_manager_or_above() or rep_id = current_rep_id())
  )
  with check (
    organization_id = current_org_id()
    and (is_org_manager_or_above() or rep_id = current_rep_id())
  );

comment on policy "pov_insert" on profile_optimization_versions is
  'Append-only history: the assigned representative or a manager/admin in the same organization.';
