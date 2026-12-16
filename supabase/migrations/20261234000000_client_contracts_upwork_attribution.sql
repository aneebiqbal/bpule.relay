-- Upwork contract attribution.
--
-- `client_contracts` stays the single financial authority. A confirmed Upwork
-- outcome contributes through an attributable link, never a second ledger: one
-- canonical contract row per Upwork job, keyed by (organization_id,
-- upwork_job_id). Offers and negotiations create no contract; a lost outcome
-- never overwrites an agreed contract. Re-running the reconciliation is
-- idempotent because the key is unique and the writer only raises invoiced or
-- collected amounts.
alter table public.client_contracts add column if not exists upwork_job_id uuid;
alter table public.client_contracts add column if not exists upwork_outcome_id uuid;

create unique index if not exists cc_org_upwork_job_idx
  on public.client_contracts (organization_id, upwork_job_id)
  where upwork_job_id is not null;

-- RLS is unchanged: every policy on client_contracts already scopes by
-- organization_id, and only admins may insert or update.
