-- The handoff worker updates the durable operation row through the same
-- admin-scoped application client that created it. There was no UPDATE
-- policy, so every status write was denied by RLS and swallowed by the
-- service's best-effort catch: the row stayed 'running' forever, which both
-- misreported the operation and blocked every future handoff for that rep
-- (rho_one_active_from_idx). Admin-only, organization-scoped.

drop policy if exists "rho_update" on responsibility_handoffs;
create policy "rho_update" on responsibility_handoffs
  for update to authenticated
  using (organization_id = current_org_id() and is_org_admin())
  with check (organization_id = current_org_id() and is_org_admin());
