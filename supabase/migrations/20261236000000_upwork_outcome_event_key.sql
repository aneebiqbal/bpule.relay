-- Upwork outcome idempotency key.
--
-- `upwork_os_outcomes` is a stage-history ledger: offer → negotiation → won /
-- lost are legitimate successive records for one job and must never be deleted.
-- What was missing was exactly-once protection for a repeated write of the SAME
-- event. The canonical business key for a future event is
-- (organization_id, job_id, stage); `outcome_event_key` stores it explicitly so
-- an idempotency key supplied by a caller can override it.
--
-- Existing rows receive a unique backfill key derived from their primary key,
-- so the NOT NULL + unique constraint can be created safely even when historical
-- duplicate populations exist. No historical row is modified or removed.

alter table public.upwork_os_outcomes add column if not exists outcome_event_key text;

update public.upwork_os_outcomes
   set outcome_event_key = id::text
 where outcome_event_key is null;

alter table public.upwork_os_outcomes alter column outcome_event_key set not null;

create unique index if not exists upwork_os_outcomes_org_event_key_idx
  on public.upwork_os_outcomes (organization_id, outcome_event_key);

-- RLS already covers every policy on this table; the new column inherits it.
