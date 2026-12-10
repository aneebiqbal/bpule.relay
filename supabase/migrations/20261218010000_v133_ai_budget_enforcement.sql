-- 20261218010000: V13.3 durable, organization-scoped AI budget enforcement.
--
-- The runtime budget (src/lib/ai/budget.ts) kept its holds and spend in
-- per-process Maps, so every instance counted separately and a restart reset
-- the cap. The reserve/settle API stays the seam, but the authoritative state
-- moves into PostgreSQL:
--
--   * relay_ai_budget_day         — per-org/day actual spend + call counters.
--   * relay_ai_budget_reservation — the held funds for an in-flight provider
--     call. 'reserved' while the call runs, then 'settled'/'partial'/'failed'
--     with the real cost, or 'released'/'expired' with no charge.
--   * relay_ai_budget_adjustment  — append-only admin corrections.
--
-- Atomicity: relay_ai_budget_reserve takes a transaction-scoped advisory lock
-- keyed by (organization, month) and then reads spent + live holds and inserts
-- the reservation in ONE transaction. Two instances therefore serialise on the
-- same critical section and can never both spend the same remaining headroom;
-- the monthly sum is exact, not eventually consistent. Settlements lock the
-- reservation row `for update` and are idempotent: a retried settle returns the
-- recorded result and never charges twice.
--
-- Holds carry a TTL. A crashed process stops settling, so the next reserve (or
-- relay_ai_budget_recover) expires stale holds and returns the funds to
-- headroom. Enforcement is restart-safe: the hold lives in the database, not in
-- the process that created it.
--
-- The tables are private to the security-definer functions below: RLS is
-- enabled with no policy and table privileges are revoked, so the functions are
-- the only path in. Admin adjustment is service-role only.

-- ── Daily spend ledger ───────────────────────────────────────────────────────
create table if not exists relay_ai_budget_day (
  organization_id    uuid not null references organizations(id) on delete cascade,
  usage_date         date not null,
  spent_micro_usd    bigint not null default 0 check (spent_micro_usd >= 0),
  gpt_spent_micro_usd bigint not null default 0 check (gpt_spent_micro_usd >= 0),
  calls              integer not null default 0 check (calls >= 0),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  primary key (organization_id, usage_date)
);

create index if not exists relay_ai_budget_day_org_month_idx
  on relay_ai_budget_day (organization_id, usage_date);

-- ── Reservations ─────────────────────────────────────────────────────────────
create table if not exists relay_ai_budget_reservation (
  id                uuid primary key default gen_random_uuid(),
  organization_id   uuid not null references organizations(id) on delete cascade,
  usage_date        date not null,
  feature           text not null default 'unknown',
  estimated_micro_usd bigint not null check (estimated_micro_usd >= 0),
  actual_micro_usd  bigint not null default 0 check (actual_micro_usd >= 0),
  status            text not null check (status in ('reserved', 'settled', 'partial', 'failed', 'released', 'expired')),
  is_gpt            boolean not null default false,
  idempotency_key   text,
  error             text,
  created_at        timestamptz not null default now(),
  expires_at        timestamptz not null,
  settled_at        timestamptz
);

-- Held funds are summed by (org, day, status) and by (org, month, status).
create index if not exists relay_ai_budget_reservation_org_day_idx
  on relay_ai_budget_reservation (organization_id, usage_date, status);
create index if not exists relay_ai_budget_reservation_org_month_idx
  on relay_ai_budget_reservation (organization_id, usage_date)
  where status = 'reserved';

-- A client retry with the same key returns the original hold instead of
-- holding or charging twice. Released/expired rows leave the index, so a
-- failed attempt can be retried under the same key.
create unique index if not exists uq_relay_ai_budget_reservation_idempotency
  on relay_ai_budget_reservation (organization_id, idempotency_key)
  where idempotency_key is not null
    and status in ('reserved', 'settled', 'partial', 'failed');

-- ── Admin adjustments ───────────────────────────────────────────────────────
create table if not exists relay_ai_budget_adjustment (
  id             uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  usage_date     date not null,
  delta_micro_usd bigint not null check (delta_micro_usd <> 0),
  reason         text not null check (length(btrim(reason)) > 0),
  actor_rep_id   uuid,
  created_at     timestamptz not null default now()
);

create index if not exists relay_ai_budget_adjustment_org_idx
  on relay_ai_budget_adjustment (organization_id, usage_date);

-- ── RLS: private tables, functions are the only path ─────────────────────────
alter table relay_ai_budget_day enable row level security;
alter table relay_ai_budget_reservation enable row level security;
alter table relay_ai_budget_adjustment enable row level security;

do $$
declare
  role_name text;
begin
  foreach role_name in array array['anon', 'authenticated', 'relay_app', 'service_role', 'relay_service'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke all on table relay_ai_budget_day, relay_ai_budget_reservation, relay_ai_budget_adjustment from %I', role_name);
    end if;
  end loop;
end
$$;

-- ── Tenant guard ────────────────────────────────────────────────────────────
-- Service roles may act for any organization; every other caller may only act
-- for the organization their signed-in rep belongs to. Without this, any
-- authenticated caller could read another org's spend or consume its headroom.
--
-- `current_user` is the function owner inside a security-definer body, so the
-- service check uses `session_user` (the login role: relay_service on the SQL
-- adapters) plus the PostgREST JWT role claim (service_role on Supabase).
create or replace function public.relay_ai_budget_is_service()
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  select session_user in ('relay_service', 'service_role')
      or coalesce(current_setting('request.jwt.claims', true), '') like '%"role":"service_role"%';
$$;

create or replace function public.relay_ai_budget_org_allowed(p_org uuid)
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  select public.relay_ai_budget_is_service()
      or p_org is not distinct from public.current_org_id();
$$;

-- ── Reserve ──────────────────────────────────────────────────────────────────
-- Holds `p_estimated_micro_usd` for one provider call. Returns jsonb
-- {ok, reason, reservation_id, duplicate, spent_micro_usd, held_micro_usd,
--  daily_limit_micro_usd, monthly_limit_micro_usd}. A rejected reservation
-- leaves the ledger unchanged.
create or replace function public.relay_ai_budget_reserve(
  p_org uuid,
  p_estimated_micro_usd bigint,
  p_daily_micro_usd bigint,
  p_monthly_micro_usd bigint,
  p_gpt_daily_micro_usd bigint default null,
  p_is_gpt boolean default false,
  p_feature text default 'unknown',
  p_idempotency_key text default null,
  p_ttl_seconds integer default 900
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_date date := (now() at time zone 'UTC')::date;
  v_est bigint := greatest(coalesce(p_estimated_micro_usd, 0), 0);
  v_spent bigint;
  v_held bigint;
  v_gpt_day_spent bigint;
  v_gpt_held bigint;
  v_month_spent bigint;
  v_month_held bigint;
  v_reason text;
  v_id uuid;
  v_existing relay_ai_budget_reservation%rowtype;
  v_month_key text := p_org::text || '|' || to_char((now() at time zone 'UTC')::date, 'YYYY-MM');
begin
  if p_org is null then
    return jsonb_build_object('ok', false, 'reason', 'organization required');
  end if;
  if not public.relay_ai_budget_org_allowed(p_org) then
    return jsonb_build_object('ok', false, 'reason', 'organization mismatch');
  end if;
  if p_daily_micro_usd is null or p_monthly_micro_usd is null then
    return jsonb_build_object('ok', false, 'reason', 'budget limits unavailable');
  end if;

  -- Serialize the whole org-month: the sums and the insert are one critical
  -- section, so concurrent instances cannot both pass the same headroom check.
  -- Transaction-scoped: released when the calling statement commits.
  perform pg_advisory_xact_lock(hashtext(v_month_key)::bigint);

  -- Recover holds a crashed process never settled before measuring headroom.
  update relay_ai_budget_reservation
     set status = 'expired'
   where organization_id = p_org
     and status = 'reserved'
     and expires_at < now();

  -- Idempotent reserve: a client retry returns the original hold.
  if p_idempotency_key is not null then
    select * into v_existing
      from relay_ai_budget_reservation
     where organization_id = p_org
       and idempotency_key = p_idempotency_key
       and status in ('reserved', 'settled', 'partial', 'failed')
     order by created_at desc
     limit 1;
    if found then
      return jsonb_build_object(
        'ok', true, 'duplicate', true, 'reservation_id', v_existing.id,
        'status', v_existing.status,
        'spent_micro_usd', (select spent_micro_usd from relay_ai_budget_day
                             where organization_id = p_org and usage_date = v_existing.usage_date),
        'held_micro_usd', (select coalesce(sum(estimated_micro_usd), 0) from relay_ai_budget_reservation
                            where organization_id = p_org and usage_date = v_existing.usage_date
                              and status = 'reserved'),
        'daily_limit_micro_usd', p_daily_micro_usd,
        'monthly_limit_micro_usd', p_monthly_micro_usd
      );
    end if;
  end if;

  insert into relay_ai_budget_day (organization_id, usage_date)
  values (p_org, v_date)
  on conflict (organization_id, usage_date) do nothing;

  -- Lock the day row for the lifetime of the transaction.
  select spent_micro_usd, gpt_spent_micro_usd
    into v_spent, v_gpt_day_spent
    from relay_ai_budget_day
   where organization_id = p_org and usage_date = v_date
   for update;

  select coalesce(sum(estimated_micro_usd), 0)
    into v_held
    from relay_ai_budget_reservation
   where organization_id = p_org and usage_date = v_date and status = 'reserved';

  select coalesce(sum(estimated_micro_usd), 0)
    into v_gpt_held
    from relay_ai_budget_reservation
   where organization_id = p_org and usage_date = v_date
     and status = 'reserved' and is_gpt;

  select coalesce(sum(spent_micro_usd), 0)
    into v_month_spent
    from relay_ai_budget_day
   where organization_id = p_org
     and usage_date >= date_trunc('month', v_date)::date;

  select coalesce(sum(estimated_micro_usd), 0)
    into v_month_held
    from relay_ai_budget_reservation
   where organization_id = p_org
     and usage_date >= date_trunc('month', v_date)::date
     and status = 'reserved';

  v_reason := case
    when v_spent + v_held + v_est > p_daily_micro_usd then 'daily budget exceeded'
    when v_month_spent + v_month_held + v_est > p_monthly_micro_usd then 'monthly budget exceeded'
    when p_is_gpt and p_gpt_daily_micro_usd is not null
         and v_gpt_day_spent + v_gpt_held + v_est > p_gpt_daily_micro_usd
      then 'gpt daily budget exceeded'
    else null
  end;

  if v_reason is not null then
    return jsonb_build_object(
      'ok', false, 'reason', v_reason,
      'spent_micro_usd', v_spent, 'held_micro_usd', v_held,
      'daily_limit_micro_usd', p_daily_micro_usd,
      'monthly_limit_micro_usd', p_monthly_micro_usd
    );
  end if;

  insert into relay_ai_budget_reservation
    (organization_id, usage_date, feature, estimated_micro_usd, status, is_gpt, idempotency_key, expires_at)
  values
    (p_org, v_date, coalesce(p_feature, 'unknown'), v_est, 'reserved', coalesce(p_is_gpt, false),
     p_idempotency_key, now() + greatest(coalesce(p_ttl_seconds, 900), 1) * interval '1 second')
  returning id into v_id;

  return jsonb_build_object(
    'ok', true, 'duplicate', false, 'reservation_id', v_id,
    'spent_micro_usd', v_spent, 'held_micro_usd', v_held + v_est,
    'daily_limit_micro_usd', p_daily_micro_usd,
    'monthly_limit_micro_usd', p_monthly_micro_usd
  );
end;
$$;

-- ── Settle ───────────────────────────────────────────────────────────────────
-- Record the real cost of a reserved call. Idempotent: the first settle wins,
-- later calls return the recorded result and never charge twice. A hold that
-- already expired is still settled (the call may have completed after the TTL),
-- which charges the real cost without double-counting the returned hold.
create or replace function public.relay_ai_budget_settle(
  p_reservation_id uuid,
  p_actual_micro_usd bigint,
  p_status text default 'settled',
  p_error text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_r relay_ai_budget_reservation%rowtype;
  v_status text := case when p_status in ('settled', 'partial', 'failed') then p_status else 'settled' end;
  v_actual bigint := greatest(coalesce(p_actual_micro_usd, 0), 0);
  v_spent bigint;
begin
  if p_reservation_id is null then
    return jsonb_build_object('ok', false, 'reason', 'reservation id required');
  end if;

  select * into v_r
    from relay_ai_budget_reservation
   where id = p_reservation_id
   for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'reservation not found');
  end if;

  if not public.relay_ai_budget_org_allowed(v_r.organization_id) then
    return jsonb_build_object('ok', false, 'reason', 'organization mismatch');
  end if;

  -- Terminal states never charge again. 'released' was an explicit no-charge.
  if v_r.status in ('settled', 'partial', 'failed', 'released') then
    select spent_micro_usd into v_spent
      from relay_ai_budget_day
     where organization_id = v_r.organization_id and usage_date = v_r.usage_date;
    return jsonb_build_object(
      'ok', true, 'duplicate', true, 'status', v_r.status,
      'actual_micro_usd', v_r.actual_micro_usd,
      'spent_micro_usd', coalesce(v_spent, 0)
    );
  end if;

  insert into relay_ai_budget_day (organization_id, usage_date)
  values (v_r.organization_id, v_r.usage_date)
  on conflict (organization_id, usage_date) do nothing;

  update relay_ai_budget_day
     set spent_micro_usd = spent_micro_usd + v_actual,
         gpt_spent_micro_usd = gpt_spent_micro_usd + case when v_r.is_gpt then v_actual else 0 end,
         calls = calls + 1,
         updated_at = now()
   where organization_id = v_r.organization_id and usage_date = v_r.usage_date;

  update relay_ai_budget_reservation
     set status = v_status, actual_micro_usd = v_actual, error = p_error, settled_at = now()
   where id = v_r.id;

  select spent_micro_usd into v_spent
    from relay_ai_budget_day
   where organization_id = v_r.organization_id and usage_date = v_r.usage_date;

  return jsonb_build_object(
    'ok', true, 'duplicate', false, 'status', v_status,
    'actual_micro_usd', v_actual,
    'spent_micro_usd', coalesce(v_spent, 0)
  );
end;
$$;

-- ── Release ──────────────────────────────────────────────────────────────────
-- Return a hold without recording spend (the call was discarded before it
-- cost anything). Idempotent.
create or replace function public.relay_ai_budget_release(p_reservation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_r relay_ai_budget_reservation%rowtype;
begin
  if p_reservation_id is null then
    return jsonb_build_object('ok', false, 'reason', 'reservation id required');
  end if;

  select * into v_r
    from relay_ai_budget_reservation
   where id = p_reservation_id
   for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'reservation not found');
  end if;

  if not public.relay_ai_budget_org_allowed(v_r.organization_id) then
    return jsonb_build_object('ok', false, 'reason', 'organization mismatch');
  end if;

  if v_r.status <> 'reserved' then
    return jsonb_build_object('ok', true, 'duplicate', true, 'status', v_r.status);
  end if;

  update relay_ai_budget_reservation
     set status = 'released', settled_at = now()
   where id = v_r.id;

  return jsonb_build_object('ok', true, 'duplicate', false, 'status', 'released');
end;
$$;

-- ── Recover ──────────────────────────────────────────────────────────────────
-- Expire every stale hold (optionally one org). Cron/ops entry point; the
-- reserve path runs the same expiration for its own org before measuring.
create or replace function public.relay_ai_budget_recover(p_org uuid default null)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid := p_org;
  v_count integer;
begin
  -- Service roles may recover any org; everyone else only their own.
  if not public.relay_ai_budget_is_service() then
    v_org := public.current_org_id();
    if v_org is null then return 0; end if;
    if p_org is not null and p_org is distinct from v_org then return 0; end if;
  end if;

  update relay_ai_budget_reservation
     set status = 'expired'
   where status = 'reserved'
     and expires_at < now()
     and (v_org is null or organization_id = v_org);

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- ── Admin adjustment ─────────────────────────────────────────────────────────
-- Auditable manual correction to one org/day. Never silently rewrites spend:
-- every adjustment is a row with a reason and actor. Service-role only.
create or replace function public.relay_ai_budget_adjust(
  p_org uuid,
  p_date date,
  p_delta_micro_usd bigint,
  p_reason text,
  p_actor uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_spent bigint;
begin
  if p_org is null or p_date is null then
    return jsonb_build_object('ok', false, 'reason', 'organization and date required');
  end if;
  if coalesce(p_delta_micro_usd, 0) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'adjustment must be non-zero');
  end if;
  if btrim(coalesce(p_reason, '')) = '' then
    return jsonb_build_object('ok', false, 'reason', 'adjustment requires a reason');
  end if;

  insert into relay_ai_budget_adjustment
    (organization_id, usage_date, delta_micro_usd, reason, actor_rep_id)
  values
    (p_org, p_date, p_delta_micro_usd, btrim(p_reason), p_actor);

  insert into relay_ai_budget_day (organization_id, usage_date)
  values (p_org, p_date)
  on conflict (organization_id, usage_date) do nothing;

  update relay_ai_budget_day
     set spent_micro_usd = greatest(spent_micro_usd + p_delta_micro_usd, 0),
         updated_at = now()
   where organization_id = p_org and usage_date = p_date
   returning spent_micro_usd into v_spent;

  return jsonb_build_object(
    'ok', true, 'spent_micro_usd', coalesce(v_spent, 0),
    'delta_micro_usd', p_delta_micro_usd
  );
end;
$$;

-- ── Status ───────────────────────────────────────────────────────────────────
-- Today + month-to-date consumption and headroom for the admin surface.
create or replace function public.relay_ai_budget_status(
  p_org uuid,
  p_daily_micro_usd bigint,
  p_monthly_micro_usd bigint,
  p_gpt_daily_micro_usd bigint default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_date date := (now() at time zone 'UTC')::date;
  v_spent bigint;
  v_calls integer;
  v_held bigint;
  v_gpt_spent bigint;
  v_gpt_held bigint;
  v_month_spent bigint;
  v_month_held bigint;
  v_available bigint;
begin
  if p_org is null then
    return jsonb_build_object('ok', false, 'reason', 'organization required');
  end if;

  if not public.relay_ai_budget_org_allowed(p_org) then
    return jsonb_build_object('ok', false, 'reason', 'organization mismatch');
  end if;

  select spent_micro_usd, gpt_spent_micro_usd, calls
    into v_spent, v_gpt_spent, v_calls
    from relay_ai_budget_day
   where organization_id = p_org and usage_date = v_date;

  select coalesce(sum(estimated_micro_usd), 0) into v_held
    from relay_ai_budget_reservation
   where organization_id = p_org and usage_date = v_date and status = 'reserved';

  select coalesce(sum(estimated_micro_usd), 0) into v_gpt_held
    from relay_ai_budget_reservation
   where organization_id = p_org and usage_date = v_date
     and status = 'reserved' and is_gpt;

  select coalesce(sum(spent_micro_usd), 0) into v_month_spent
    from relay_ai_budget_day
   where organization_id = p_org
     and usage_date >= date_trunc('month', v_date)::date;

  select coalesce(sum(estimated_micro_usd), 0) into v_month_held
    from relay_ai_budget_reservation
   where organization_id = p_org
     and usage_date >= date_trunc('month', v_date)::date
     and status = 'reserved';

  v_available := greatest(
    least(
      coalesce(p_daily_micro_usd, 0) - coalesce(v_spent, 0) - v_held,
      coalesce(p_monthly_micro_usd, 0) - v_month_spent - v_month_held
    ),
    0
  );

  return jsonb_build_object(
    'ok', true,
    'date', v_date,
    'spent_micro_usd', coalesce(v_spent, 0),
    'held_micro_usd', v_held,
    'calls', coalesce(v_calls, 0),
    'month_spent_micro_usd', v_month_spent,
    'month_held_micro_usd', v_month_held,
    'gpt_spent_micro_usd', coalesce(v_gpt_spent, 0),
    'gpt_held_micro_usd', v_gpt_held,
    'available_micro_usd', v_available,
    'daily_limit_micro_usd', p_daily_micro_usd,
    'monthly_limit_micro_usd', p_monthly_micro_usd,
    'gpt_daily_limit_micro_usd', p_gpt_daily_micro_usd,
    'daily_exceeded', coalesce(v_spent, 0) + v_held >= coalesce(p_daily_micro_usd, 0),
    'monthly_exceeded', v_month_spent + v_month_held >= coalesce(p_monthly_micro_usd, 0)
  );
end;
$$;

-- ── Grants ───────────────────────────────────────────────────────────────────
-- The tables are private (RLS with no policy); only the functions are exposed.
-- Adjustment and recovery stay service-role only.
do $$
declare
  role_name text;
begin
  -- The tenant guard helpers are an implementation detail of the functions below.
  execute 'revoke all on function public.relay_ai_budget_org_allowed(uuid) from public';
  execute 'revoke all on function public.relay_ai_budget_is_service() from public';

  foreach role_name in array array['authenticated', 'relay_app', 'service_role', 'relay_service'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('grant execute on function public.relay_ai_budget_reserve(uuid, bigint, bigint, bigint, bigint, boolean, text, text, integer) to %I', role_name);
      execute format('grant execute on function public.relay_ai_budget_settle(uuid, bigint, text, text) to %I', role_name);
      execute format('grant execute on function public.relay_ai_budget_release(uuid) to %I', role_name);
      execute format('grant execute on function public.relay_ai_budget_status(uuid, bigint, bigint, bigint) to %I', role_name);
    end if;
  end loop;

  foreach role_name in array array['service_role', 'relay_service'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('grant execute on function public.relay_ai_budget_recover(uuid) to %I', role_name);
      execute format('grant execute on function public.relay_ai_budget_adjust(uuid, date, bigint, text, uuid) to %I', role_name);
    end if;
  end loop;
end
$$;

comment on table relay_ai_budget_day is
  'Per-organization daily AI spend ledger. Holds live in relay_ai_budget_reservation; the reserve/settle functions enforce caps atomically.';
comment on table relay_ai_budget_reservation is
  'Held AI budget for an in-flight provider call. reserved = in flight, settled/partial/failed = real cost recorded, released/expired = no charge.';
comment on table relay_ai_budget_adjustment is
  'Append-only admin corrections to relay_ai_budget_day. Every adjustment carries a reason and actor.';
comment on function public.relay_ai_budget_reserve(uuid, bigint, bigint, bigint, bigint, boolean, text, text, integer) is
  'Atomically hold estimated AI budget for one org, enforcing daily/monthly (and optional GPT daily) caps. Idempotent by key; expires stale holds.';
comment on function public.relay_ai_budget_settle(uuid, bigint, text, text) is
  'Idempotently record the real cost of a reserved call. The first settle wins; later calls never charge twice.';
comment on function public.relay_ai_budget_adjust(uuid, date, bigint, text, uuid) is
  'Service-role admin adjustment to one org/day, written to the audit table.';
