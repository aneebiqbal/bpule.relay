-- Durable research runs.
--
-- The executor (src/lib/content/research/run.ts) is transport-agnostic and
-- appends state changes. The default adapter wrote to a temp file, which does
-- not survive a restart and is invisible to every other process. This table is
-- the canonical store: one row per run, organization-scoped, with the partial
-- unique index guaranteeing a persona never has two runs in flight at once.

create table if not exists content_research_runs (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  persona_id      uuid not null references content_personas(id) on delete cascade,
  profession      text not null,
  query           text not null,
  status          text not null check (status in ('running', 'succeeded', 'failed', 'cancelled')),
  stages          jsonb not null default '[]',
  sources         jsonb not null default '[]',
  findings        jsonb not null default '[]',
  error           text,
  cancel_requested boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  completed_at    timestamptz
);

create index if not exists content_research_runs_persona_idx
  on content_research_runs (persona_id, created_at desc);
create index if not exists content_research_runs_org_idx
  on content_research_runs (organization_id);

-- At most one run in flight per persona: a second request must reuse or wait,
-- never fork a duplicate provider hammering.
create unique index if not exists content_research_runs_one_running
  on content_research_runs (persona_id) where status = 'running';

alter table content_research_runs enable row level security;

drop policy if exists "content_research_runs_owner" on content_research_runs;
create policy "content_research_runs_owner" on content_research_runs
  for all using (
    organization_id = current_org_id()
  );

comment on table content_research_runs is 'Durable PLAN->RANK research runs; state transitions append via update.';
comment on column content_research_runs.findings is 'Verified findings with sourceUrls, relevance and evidence quality.';
