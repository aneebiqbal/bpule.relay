-- Upwork apply/skip reasoning: the rep's explicit decision and its reason.
-- Additive only; historical rows stay null (no decision recorded yet).
alter table upwork_jobs add column if not exists decision text check (decision in ('apply', 'skip'));
alter table upwork_jobs add column if not exists decision_reason text;
alter table upwork_jobs add column if not exists decided_at timestamptz;
alter table upwork_jobs add column if not exists decided_by uuid;

create index if not exists upwork_jobs_decision_idx on upwork_jobs (organization_id, decision) where decision is not null;

comment on column upwork_jobs.decision is 'Rep decision: apply or skip. Null = not decided.';
comment on column upwork_jobs.decision_reason is 'Why the rep applied or skipped; skip requires a reason.';
