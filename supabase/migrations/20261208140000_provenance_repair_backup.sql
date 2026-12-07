-- Sender-provenance repair audit (V7.3.1).
--
-- Every historical attribution repair is snapshotted here before it is applied,
-- so the change is reversible with `scripts/repair-sender-provenance.ts
-- --rollback <runId>`. The table is written by an operator run, never by the
-- application, and carries the organization id so a repair can never cross
-- tenants. DDL only: the data repair itself is dry-run/apply/rollback driven.
create table if not exists public.relay_provenance_repair (
  id bigint generated always as identity primary key,
  repair_run_id uuid not null,
  organization_id uuid not null,
  table_name text not null,
  row_id uuid not null,
  category text not null,
  old_sender_profile_id uuid,
  new_sender_profile_id uuid,
  old_sender_attribution_status text,
  new_sender_attribution_status text,
  reason text not null,
  repaired_at timestamptz not null default now()
);

create index if not exists relay_provenance_repair_run_idx
  on public.relay_provenance_repair (repair_run_id);
create index if not exists relay_provenance_repair_row_idx
  on public.relay_provenance_repair (table_name, row_id);

comment on table public.relay_provenance_repair is
  'Snapshot of each sender-provenance repair, keyed by run for idempotent re-runs and rollback.';
