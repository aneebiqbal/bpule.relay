-- 20261129110000: durable in-flight limits for AI work.
--
-- Research SEARCH and AI brief generation are the two long, CPU/network-heavy
-- requests. On a single-core VPS the right behaviour under excess concurrency
-- is to reject fast, not to queue on one core (see docs/perf/STUDIO_V3_BENCH.md
-- §"Recommended concurrency limits"). The per-persona research unique index
-- already rejects duplicate research; this table adds the missing org/global
-- ceilings for research, briefs and image jobs.
--
-- A claim is a row with a TTL, so a crashed request expires on its own instead
-- of blocking the organisation forever (the failure mode the research reaper
-- was added for). `content_work_claim` serialises on a transaction-scoped
-- advisory lock, so the limit cannot be oversold by concurrent callers.
--
-- The table is private to the two security-definer functions below: application
-- roles get EXECUTE. No policy is created on purpose, so RLS denies every direct
-- read and write even where a bootstrap's blanket grant re-adds table
-- privileges; the functions are the only intended path in.

create table if not exists content_work_claims (
  id         uuid primary key default gen_random_uuid(),
  scope      text not null,
  work_key   text not null,
  owner      text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists content_work_claims_scope_idx
  on content_work_claims (scope, work_key, expires_at);

alter table content_work_claims enable row level security;

-- No policy is created on purpose: with RLS enabled and no policy, every role
-- is denied. The functions are the only path in.
do $$
declare
  role_name text;
begin
  foreach role_name in array array['anon', 'authenticated', 'relay_app', 'service_role', 'relay_service'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke all on table content_work_claims from %I', role_name);
    end if;
  end loop;
end
$$;

create or replace function content_work_claim(
  p_scope text,
  p_key text,
  p_owner text,
  p_limit int,
  p_ttl_seconds int
) returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  -- Serialize the count-and-insert. The lock is transaction-scoped, so it is
  -- released when the calling statement's transaction ends.
  perform pg_advisory_xact_lock(hashtext(p_scope || '|' || p_key)::bigint);
  delete from content_work_claims where expires_at < now();

  if (select count(*) from content_work_claims where scope = p_scope and work_key = p_key) >= p_limit then
    return false;
  end if;

  insert into content_work_claims (scope, work_key, owner, expires_at)
  values (p_scope, p_key, p_owner, now() + p_ttl_seconds * interval '1 second');
  return true;
end
$$;

create or replace function content_work_release(p_scope text, p_key text, p_owner text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  delete from content_work_claims
  where scope = p_scope and work_key = p_key and owner = p_owner;
end
$$;

-- EXECUTE is granted to PUBLIC by default; scope it to the application roles.
do $$
declare
  role_name text;
begin
  foreach role_name in array array['authenticated', 'relay_app', 'service_role', 'relay_service'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke all on function content_work_claim(text, text, text, int, int) from public');
      execute format('grant execute on function content_work_claim(text, text, text, int, int) to %I', role_name);
      execute format('revoke all on function content_work_release(text, text, text) from public');
      execute format('grant execute on function content_work_release(text, text, text) to %I', role_name);
    end if;
  end loop;
end
$$;

comment on table content_work_claims is
  'TTL-bounded in-flight claims for AI work; enforced by content_work_claim/content_work_release.';
comment on function content_work_claim(text, text, text, int, int) is
  'Atomically claim a slot under (scope, key) up to p_limit, or return false. Expired claims are reaped.';
