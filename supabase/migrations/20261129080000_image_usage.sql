-- 20261129080000: durable, organization-scoped image generation accounting.
--
-- The Studio image route used to keep its daily quota in a per-process Map, so
-- every instance counted separately and a restart reset the limit. These tables
-- move the quota into PostgreSQL:
--
--   * content_image_generation_logs — one row per provider attempt (success or
--     failure), with provider/model/cost and a prompt HASH (never the prompt).
--   * content_image_reservations    — the held quota slot. A reservation is
--     'reserved' while the provider call is in flight, 'committed' after a
--     usable image, and 'released' (refunded) on failure.
--   * content_image_daily_counters  — the atomic per-org/day counter. The
--     reservation statement upserts it with `WHERE reserved_count < limit`, so
--     concurrent requests serialise on the counter row and can never oversell.
--
-- RLS matches content_drafts (0021): every policy ANDs on
-- organization_id = current_org_id(), so a row from another organization always
-- returns zero. Grants are table privileges only; RLS stays the boundary.

-- ── Ledger ──────────────────────────────────────────────────────────────────
create table if not exists content_image_generation_logs (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  persona_id      uuid references content_personas(id) on delete set null,
  draft_id        uuid references content_drafts(id) on delete set null,
  auth_user_id    text,
  provider        text not null,
  model           text not null,
  status          text not null check (status in ('succeeded', 'failed')),
  cost_usd        double precision check (cost_usd is null or cost_usd >= 0),
  estimated       boolean not null default true,
  prompt_hash     text not null,
  created_at      timestamptz not null default now()
);

create index if not exists idx_content_image_generation_logs_org_day
  on content_image_generation_logs (organization_id, created_at desc);
create index if not exists idx_content_image_generation_logs_draft
  on content_image_generation_logs (draft_id) where draft_id is not null;

alter table content_image_generation_logs enable row level security;

drop policy if exists content_image_generation_logs_select on content_image_generation_logs;
create policy content_image_generation_logs_select on content_image_generation_logs for select
  to authenticated using (organization_id = current_org_id());

drop policy if exists content_image_generation_logs_insert on content_image_generation_logs;
create policy content_image_generation_logs_insert on content_image_generation_logs for insert
  to authenticated with check (organization_id = current_org_id());

-- ── Reservations ────────────────────────────────────────────────────────────
create table if not exists content_image_reservations (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  auth_user_id    text,
  persona_id      uuid references content_personas(id) on delete set null,
  draft_id        uuid references content_drafts(id) on delete set null,
  prompt_hash     text not null,
  idempotency_key text,
  day             date not null,
  status          text not null check (status in ('reserved', 'committed', 'released')),
  created_at      timestamptz not null default now(),
  released_at     timestamptz
);

-- A client retry with the same key must not hold or charge twice. Released rows
-- drop out of the index, so a failed attempt can be retried with the same key.
create unique index if not exists uq_content_image_reservations_idempotency_key
  on content_image_reservations (organization_id, idempotency_key)
  where idempotency_key is not null and status in ('reserved', 'committed');

-- With no client key, the prompt hash is the idempotency signal.
create unique index if not exists uq_content_image_reservations_prompt_hash
  on content_image_reservations (organization_id, auth_user_id, prompt_hash)
  where idempotency_key is null and auth_user_id is not null
    and status in ('reserved', 'committed');

create index if not exists idx_content_image_reservations_org_day
  on content_image_reservations (organization_id, day, status);

alter table content_image_reservations enable row level security;

drop policy if exists content_image_reservations_select on content_image_reservations;
create policy content_image_reservations_select on content_image_reservations for select
  to authenticated using (organization_id = current_org_id());

drop policy if exists content_image_reservations_insert on content_image_reservations;
create policy content_image_reservations_insert on content_image_reservations for insert
  to authenticated with check (organization_id = current_org_id());

drop policy if exists content_image_reservations_update on content_image_reservations;
create policy content_image_reservations_update on content_image_reservations for update
  to authenticated using (organization_id = current_org_id())
  with check (organization_id = current_org_id());

-- ── Daily counters ──────────────────────────────────────────────────────────
create table if not exists content_image_daily_counters (
  organization_id uuid not null references organizations(id) on delete cascade,
  day             date not null,
  reserved_count  integer not null default 0 check (reserved_count >= 0),
  primary key (organization_id, day)
);

alter table content_image_daily_counters enable row level security;

drop policy if exists content_image_daily_counters_select on content_image_daily_counters;
create policy content_image_daily_counters_select on content_image_daily_counters for select
  to authenticated using (organization_id = current_org_id());

drop policy if exists content_image_daily_counters_insert on content_image_daily_counters;
create policy content_image_daily_counters_insert on content_image_daily_counters for insert
  to authenticated with check (organization_id = current_org_id());

drop policy if exists content_image_daily_counters_update on content_image_daily_counters;
create policy content_image_daily_counters_update on content_image_daily_counters for update
  to authenticated using (organization_id = current_org_id())
  with check (organization_id = current_org_id());

-- ── Grants ──────────────────────────────────────────────────────────────────
-- The Aiven bootstrap grants existing tables explicitly, so new tables grant
-- their own access. Idempotent; RLS remains the authorization boundary.
do $$
declare
  role_name text;
begin
  foreach role_name in array array['anon', 'authenticated', 'service_role', 'relay_app', 'relay_service'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format(
        'grant select on content_image_generation_logs, content_image_reservations, content_image_daily_counters to %I',
        role_name
      );
      if role_name in ('authenticated', 'relay_app', 'service_role', 'relay_service') then
        execute format(
          'grant insert, update, delete on content_image_generation_logs, content_image_reservations, content_image_daily_counters to %I',
          role_name
        );
      end if;
    end if;
  end loop;
end
$$;

comment on table content_image_generation_logs is
  'Append-only Studio image attempts. prompt_hash is a SHA-256 of the prompt; the prompt text is never stored.';
comment on table content_image_reservations is
  'Held daily image quota. committed = charged, released = refunded, reserved = provider call in flight.';
comment on table content_image_daily_counters is
  'Atomic per-organization daily image reservation counter; the reservation statement enforces the limit.';
