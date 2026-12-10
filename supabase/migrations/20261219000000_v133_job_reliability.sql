-- 20261219000000: V13.3 background-job reliability.
--
-- Adds the missing operator controls around the existing operational_jobs
-- outbox: explicit cancellation, a durable per-org/per-kind last-success
-- ledger, and a budget release path so a research reservation whose model call
-- never happened is not permanently counted against the cap.
--
-- No new scheduler and no new job kinds. The worker runtime in
-- src/lib/scheduler/run.ts keeps owning planning, claiming, retries, leases
-- and dead-lettering.

-- ── Cancellation ─────────────────────────────────────────────────────────────
-- A cancelled row keeps its dedupe key, so replanning the same business date
-- cannot silently resurrect cancelled work. Only PENDING rows are cancellable;
-- a RUNNING row owns its executor and cannot be interrupted safely.
alter table operational_jobs drop constraint if exists operational_jobs_state_check;
alter table operational_jobs add constraint operational_jobs_state_check
  check (state in ('pending', 'running', 'done', 'dead', 'cancelled'));

alter table operational_jobs
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancel_reason text;

-- Terminal failures are listed per organisation, newest first.
create index if not exists oj_org_state_updated_idx
  on operational_jobs (organization_id, state, updated_at desc);

comment on column operational_jobs.cancelled_at is
  'When a queued job was cancelled. Running jobs are never cancelled in place.';
comment on column operational_jobs.cancel_reason is
  'Who/why context for a cancellation, capped at 500 chars by the writer.';

-- ── Last successful execution ────────────────────────────────────────────────
-- One row per (organisation, job kind). Written after a job reaches done, so
-- the admin surface can answer "when did this last work" without scanning the
-- whole outbox. Internal machinery: RLS enabled with no policies, exactly like
-- operational_jobs, so only the service role reads or writes it.
create table if not exists operational_job_last_success (
  organization_id uuid not null references organizations(id) on delete cascade,
  job_kind text not null,
  business_date date not null,
  job_id uuid,
  completed_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, job_kind)
);

create index if not exists ojls_org_completed_idx
  on operational_job_last_success (organization_id, completed_at desc);

alter table operational_job_last_success enable row level security;

comment on table operational_job_last_success is
  'Durable last-successful-execution ledger, one row per organization and job kind. Written by the scheduler after a job completes; read by admin diagnostics.';

-- ── Research budget release ──────────────────────────────────────────────────
-- relay_ai_reserve increments before a model call. If the call never happens
-- (the synthesis boundary throws), the reservation must come back or the
-- ledger over-counts and an organisation can be capped by spend it never made.
-- Decrements are clamped at zero so a double release cannot create credit.
create or replace function public.relay_ai_release(
  p_org uuid,
  p_cents integer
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
begin
  update relay_ai_usage
     set calls = greatest(calls - 1, 0),
         cents = greatest(cents - v_cost, 0),
         updated_at = now()
   where organization_id = p_org
     and usage_date = v_date
     and calls > 0;

  select calls, cents into v_day_calls, v_day_cents
    from relay_ai_usage where organization_id = p_org and usage_date = v_date;

  return jsonb_build_object(
    'ok', true,
    'reason', null,
    'calls', coalesce(v_day_calls, 0),
    'cents', coalesce(v_day_cents, 0)
  );
end;
$$;

-- Tenant boundary: these ledger functions mutate a caller-supplied
-- organization, so they are service-boundary only. The research orchestrator,
-- retry route and daily cycle all resolve the store over `serviceDbClient()`
-- (no authenticated identity); an authenticated caller therefore cannot reach
-- them at all. Granting `authenticated`/`relay_app` would let any signed-in
-- user decrement another organization's ledger, because `current_org_id()`
-- cannot be trusted as a guard under the standard-Postgres adapter, whose
-- service connection carries no JWT claims for `request_is_service_role()`.
-- Service roles may pass any organization, matching every other scheduler
-- writer. Keep this grant list narrow if a future authenticated caller appears.
revoke all on function public.relay_ai_release(uuid, integer) from public;
revoke all on function public.relay_ai_release(uuid, integer) from authenticated, relay_app;

do $$
declare
  role_name text;
begin
  -- The live deployment's service role is `relay_service`; `service_role` is
  -- the Supabase name. Grant whichever exist so the scheduler can execute it.
  foreach role_name in array array['service_role', 'relay_service'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('grant execute on function public.relay_ai_release(uuid, integer) to %I', role_name);
    end if;
  end loop;
end
$$;

comment on function public.relay_ai_release(uuid, integer) is
  'Return one reserved AI call when the model call never happened. Clamped at zero; no-op when there is no ledger row for today. Service-role only: it mutates a caller-supplied organization.';

-- Same trust boundary as release: relay_ai_reserve (20261211030000) was granted
-- to authenticated/relay_app without checking p_org, so any caller could also
-- increment another organization's ledger and burn its cap. Every application
-- call site uses the service boundary, so close the grant idempotently rather
-- than rewriting an already-applied migration. Keep service_role executable.
revoke all on function public.relay_ai_reserve(uuid, integer, integer, integer, integer, integer)
  from authenticated, relay_app;

-- The original grant named only `service_role`; the live deployment runs the
-- scheduler as `relay_service`, so grant it too (idempotent, existence-checked).
do $$
declare
  role_name text;
begin
  foreach role_name in array array['service_role', 'relay_service'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('grant execute on function public.relay_ai_reserve(uuid, integer, integer, integer, integer, integer) to %I', role_name);
    end if;
  end loop;
end
$$;

comment on function public.relay_ai_reserve(uuid, integer, integer, integer, integer, integer) is
  'Atomically reserve one AI call against an organization caps. Service-role only after the V13.3 tenant-guard fix; mutates a caller-supplied organization.';
