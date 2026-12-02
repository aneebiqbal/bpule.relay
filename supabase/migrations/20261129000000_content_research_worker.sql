-- Content research becomes an asynchronous operational job.
--
-- The research executor already owns planning, provenance, retries,
-- cancellation, dedupe and an honest zero-source failure. What it did not have
-- was a durable home: the run log was a JSON file in os.tmpdir(), so progress
-- was lost with the process and the daily-brief request had to wait for the
-- whole run. `operational_jobs` is the ONE job authority, so research joins it
-- as a job kind and persists each stage transition in `content_research_runs`.

alter table operational_jobs drop constraint if exists operational_jobs_job_kind_check;
alter table operational_jobs add constraint operational_jobs_job_kind_check
  check (job_kind in (
    'OPEN_DAY',
    'EVALUATE_REP_DAY',
    'EMIT_WARNING',
    'EMIT_ESCALATION',
    'CLOSE_MISSED_DAY',
    'PREPARE_CARRYOVER',
    'EVALUATE_FOLLOWUP',
    'ENQUEUE_EMAIL',
    'SYNC_MAILBOX',
    'SEND_EMAIL',
    'SEND_FOLLOWUP',
    'PROCESS_INBOUND_EMAIL',
    'RETRY_EMAIL',
    'DISCOVER_PROSPECTS',
    'CONTENT_RESEARCH'
  ));

-- One row per executor run. `id` is the executor's run id, so the client can
-- poll the same id the worker is writing. Stages/sources/findings are the
-- executor's own JSON shapes; the worker runs as the service role and is the
-- only writer.
create table if not exists content_research_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  persona_id uuid not null references content_personas(id) on delete cascade,
  profession text not null,
  query text not null,
  status text not null check (status in ('pending', 'running', 'succeeded', 'failed', 'cancelled')),
  stages jsonb not null default '[]'::jsonb,
  sources jsonb not null default '[]'::jsonb,
  findings jsonb not null default '[]'::jsonb,
  error text,
  cancel_requested boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

create index if not exists content_research_runs_persona_idx
  on content_research_runs (persona_id, created_at desc);
create index if not exists content_research_runs_org_idx
  on content_research_runs (organization_id, status);

alter table content_research_runs enable row level security;

-- Read-only product surface: a rep can watch their own persona's runs. There is
-- deliberately no insert/update/delete policy — the worker is the only writer.
drop policy if exists content_research_runs_select on content_research_runs;
create policy content_research_runs_select on content_research_runs for select
  to authenticated using (organization_id = current_org_id());

-- Aiven names the application role `relay_app`; Supabase uses `authenticated`.
do $$
declare
  role_name text;
begin
  foreach role_name in array array['authenticated', 'relay_app'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke insert, update, delete on content_research_runs from %I', role_name);
      execute format('grant select on content_research_runs to %I', role_name);
    end if;
  end loop;
  -- The worker writes as the service role; grant it explicitly so the run log
  -- works no matter which owner role created the table.
  foreach role_name in array array['relay_service', 'service_role'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('grant select, insert, update on content_research_runs to %I', role_name);
    end if;
  end loop;
end
$$;

comment on table content_research_runs is
  'Durable research-run log written by the CONTENT_RESEARCH operational job; one row per executor run, polled by the Studio research surface.';
comment on constraint operational_jobs_job_kind_check on operational_jobs is
  'CONTENT_RESEARCH drains the profession research executor through the same outbox and claim model as every other job.';
