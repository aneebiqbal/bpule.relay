-- 20261211030000: V10-F durable dossier research.
--
-- content_research_runs stays the single run authority. subject_type/subject_id
-- bind a run to an opportunity/dossier instead of a content persona; a dossier
-- has no persona, so persona_id becomes nullable. The existing one-running
-- partial index is on persona_id, and Postgres treats NULLs as distinct, so
-- several subject-scoped runs may be in flight at once.
--
-- relay_ai_usage is a per-org/day call ledger. Caps live in the application
-- (env-overridable), not the schema; relay_ai_reserve applies them atomically
-- inside one function call so two concurrent requests cannot both slip past a
-- cap. It increments first and rolls back when the result would exceed a cap,
-- which keeps the counter exact without a second round trip.

alter table content_research_runs
  add column if not exists subject_type text,
  add column if not exists subject_id text,
  add column if not exists budget_cents integer,
  add column if not exists ai_calls integer not null default 0;

create index if not exists content_research_runs_org_subject_idx
  on content_research_runs (organization_id, subject_type, subject_id);

alter table content_research_runs alter column persona_id drop not null;

comment on column content_research_runs.subject_type is
  'Optional subject scope: opportunity, dossier, lead, upwork_job. NULL keeps the original persona-scoped meaning.';
comment on column content_research_runs.subject_id is
  'Primary key of the subject row within the organization. Not a FK: subjects live in several tables.';
comment on column content_research_runs.budget_cents is
  'AI budget ceiling for this run in cents. NULL means the org default applies.';
comment on column content_research_runs.ai_calls is
  'Model calls actually made by this run. Deterministic stages never increment it.';

-- ── AI usage ledger ──────────────────────────────────────────────────────────
create table if not exists relay_ai_usage (
  organization_id uuid not null references organizations(id) on delete cascade,
  usage_date date not null,
  calls integer not null default 0 check (calls >= 0),
  cents integer not null default 0 check (cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, usage_date)
);

create index if not exists relay_ai_usage_org_month_idx
  on relay_ai_usage (organization_id, usage_date);

alter table relay_ai_usage enable row level security;

drop policy if exists relay_ai_usage_select on relay_ai_usage;
create policy relay_ai_usage_select on relay_ai_usage
  for select to authenticated
  using (organization_id = current_org_id());

do $$
declare
  role_name text;
begin
  foreach role_name in array array['authenticated', 'relay_app'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('grant select on relay_ai_usage to %I', role_name);
    end if;
  end loop;
end
$$;

-- Atomically reserve one call. Returns jsonb {ok, reason, calls, cents}: `calls`
-- and `cents` are the day totals after a successful reservation. A rejected
-- reservation leaves the ledger unchanged.
create or replace function public.relay_ai_reserve(
  p_org uuid,
  p_cents integer,
  p_daily_calls integer,
  p_monthly_calls integer,
  p_daily_cents integer,
  p_monthly_cents integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_date date := current_date;
  v_cost integer := greatest(coalesce(p_cents, 0), 0);
  v_day_calls integer;
  v_day_cents integer;
  v_month_calls integer;
  v_month_cents integer;
  v_reason text;
begin
  insert into relay_ai_usage (organization_id, usage_date, calls, cents)
  values (p_org, v_date, 1, v_cost)
  on conflict (organization_id, usage_date)
  do update
    set calls = relay_ai_usage.calls + 1,
        cents = relay_ai_usage.cents + v_cost,
        updated_at = now();

  select calls, cents into v_day_calls, v_day_cents
    from relay_ai_usage where organization_id = p_org and usage_date = v_date;

  select coalesce(sum(calls), 0), coalesce(sum(cents), 0)
    into v_month_calls, v_month_cents
    from relay_ai_usage
   where organization_id = p_org
     and usage_date >= date_trunc('month', v_date)::date;

  v_reason := case
    when v_day_calls > p_daily_calls then 'daily call cap exceeded'
    when v_day_cents > p_daily_cents then 'daily cost cap exceeded'
    when v_month_calls > p_monthly_calls then 'monthly call cap exceeded'
    when v_month_cents > p_monthly_cents then 'monthly cost cap exceeded'
    else null
  end;

  if v_reason is not null then
    update relay_ai_usage
       set calls = calls - 1,
           cents = cents - v_cost,
           updated_at = now()
     where organization_id = p_org and usage_date = v_date;
    return jsonb_build_object(
      'ok', false, 'reason', v_reason,
      'calls', v_day_calls, 'cents', v_day_cents
    );
  end if;

  return jsonb_build_object(
    'ok', true, 'reason', null,
    'calls', v_day_calls, 'cents', v_day_cents
  );
end;
$$;

revoke all on function public.relay_ai_reserve(uuid, integer, integer, integer, integer, integer) from public;

do $$
declare
  role_name text;
begin
  foreach role_name in array array['authenticated', 'relay_app', 'service_role'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('grant execute on function public.relay_ai_reserve(uuid, integer, integer, integer, integer, integer) to %I', role_name);
    end if;
  end loop;
end
$$;

comment on table relay_ai_usage is
  'Per-organization daily AI call/cost ledger. relay_ai_reserve increments and enforces caps atomically; the app also mirrors model telemetry in ai_traces.';
