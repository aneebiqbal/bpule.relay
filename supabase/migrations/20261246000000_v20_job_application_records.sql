-- RELAY V20.4 — Direct Apply reply / interview / outcome records.
--
-- The status dropdown records THAT a stage happened; these rows record WHAT
-- happened, with the commercial detail a rep actually needs. Append-only: a
-- correction is a new row, never an edit of history.

create table if not exists job_application_records (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  application_id uuid not null references applications(id) on delete cascade,
  job_id uuid not null,
  profile_id uuid,
  rep_id uuid references reps(id) on delete set null,
  kind text not null check (kind in ('reply','interview','outcome')),
  -- outcome only: the commercial result.
  outcome_type text check (outcome_type in ('offer','hired','rejected','withdrawn')),
  -- Personal employment vs a company service contract are different businesses
  -- and must never be merged into one pipeline.
  contract_kind text check (contract_kind in ('personal_employment','company_service')),
  value_amount numeric(12,2),
  value_currency text,
  occurred_at timestamptz not null default now(),
  note text not null default '',
  created_by uuid references reps(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists jar_application_idx on job_application_records (application_id, occurred_at);
create index if not exists jar_org_job_idx on job_application_records (organization_id, job_id);

alter table job_application_records enable row level security;

drop policy if exists "jar_select" on job_application_records;
create policy "jar_select" on job_application_records
  for select to authenticated using (organization_id = current_org_id());

drop policy if exists "jar_insert" on job_application_records;
create policy "jar_insert" on job_application_records
  for insert to authenticated with check (organization_id = current_org_id());

comment on table job_application_records is
  'Direct Apply reply, interview and outcome records. A status transition says it happened; these rows say what happened.';
