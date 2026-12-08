-- ============================================================================
-- V10.1: Canonical commercial outcomes.
--
-- Reuses the orphaned client_contracts table as the single commercial memory:
-- one row per won lead. The AGREED contract value (budget_earned) is stored
-- separately from COLLECTED revenue (collected_amount) so an estimate or agreed
-- figure is never presented as money in the bank. Additive only; no historical
-- values are invented.
--
-- Every read/write is scoped by organization_id.
-- ============================================================================

alter table client_contracts
  add column if not exists lead_id uuid references leads(id) on delete set null,
  add column if not exists owner_rep_id uuid references reps(id) on delete set null,
  add column if not exists acquisition_source text,
  add column if not exists status text not null default 'won'
    check (status in ('won', 'collected', 'written_off')),
  add column if not exists collected_amount numeric,
  add column if not exists collected_currency text,
  add column if not exists collected_at timestamptz,
  add column if not exists recorded_by uuid references reps(id) on delete set null,
  add column if not exists recorded_at timestamptz,
  add column if not exists evidence_note text;

-- A lead-derived outcome has no profile of its own; the lead's sender/best
-- profile is linked when present. Relaxing the old NOT NULL keeps portfolio
-- imports (which always have a profile) and lead outcomes in one table.
alter table client_contracts alter column profile_id drop not null;

-- One commercial outcome per lead. Partial so imported portfolio rows (which
-- have no lead) are unaffected.
create unique index if not exists cc_lead_outcome_idx
  on client_contracts (lead_id) where lead_id is not null;

create index if not exists cc_org_status_idx on client_contracts (organization_id, status);
create index if not exists cc_org_lead_idx on client_contracts (organization_id, lead_id);

-- ============================================================================
-- RLS — same shape as the V9 company-knowledge policies: org members read,
-- that org's admin writes. Recreated so the expressions are explicit.
-- ============================================================================

drop policy if exists cc_select on client_contracts;
create policy cc_select on client_contracts
  for select to authenticated
  using (
    organization_id = (select organization_id from reps where id = public.current_rep_id())
    or public.is_admin()
  );

drop policy if exists cc_insert on client_contracts;
create policy cc_insert on client_contracts
  for insert to authenticated
  with check (
    organization_id = (select organization_id from reps where id = public.current_rep_id())
    and public.is_admin()
  );

drop policy if exists cc_update on client_contracts;
create policy cc_update on client_contracts
  for update to authenticated
  using (
    organization_id = (select organization_id from reps where id = public.current_rep_id())
    and public.is_admin()
  )
  with check (
    organization_id = (select organization_id from reps where id = public.current_rep_id())
    and public.is_admin()
  );

drop policy if exists cc_delete on client_contracts;
create policy cc_delete on client_contracts
  for delete to authenticated
  using (
    organization_id = (select organization_id from reps where id = public.current_rep_id())
    and public.is_admin()
  );

comment on table client_contracts is
  'Commercial outcomes. One lead-linked row per won deal: agreed value (budget_earned) is separate from collected revenue (collected_amount).';
comment on column client_contracts.acquisition_source is
  'Lead acquisition source (or dossier source) attributed to this deal.';
