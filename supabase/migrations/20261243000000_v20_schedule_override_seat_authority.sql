-- RELAY V20 — guarantee schedule-override read authority for canonical seats.
--
-- `so_select` was originally created in 20261217000000 with the canonical
-- `identity_assignments` branch, then 20261225000000 dropped and recreated it
-- WITHOUT that branch. A database that applied 20261225000000 after
-- 20261217000000 therefore kept the seat authority, while one that applied them
-- in the other order (or replayed 20261225000000) lost it — a rep assigned
-- through Work Setup could not read their own pauses and one-day exceptions.
--
-- Both source files were edited after production recorded them, so the ledger
-- will never replay the correction. This migration is the idempotent
-- reconciliation: it converges `so_select` to the canonical policy on any
-- starting state and is safe to re-run.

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
