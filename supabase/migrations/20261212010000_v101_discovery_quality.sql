-- 20261212010000: Relay V10.1 — discovery quality.
--
-- Separates real purchasing demand from hiring intelligence and strategic
-- noise, stores the classification with its evidence, adds configurable ICP,
-- rejection, stale review and cross-source identity. Nothing here deletes an
-- existing dossier; it only adds columns, backfills derived values and seeds a
-- default profile per organization.

-- ── Dossier classification + identity + review state ─────────────────────────
alter table opportunity_dossiers
  add column if not exists intent text,
  add column if not exists intent_reasons jsonb not null default '[]'::jsonb,
  add column if not exists employment_signal boolean not null default false,
  add column if not exists company_domain text,
  add column if not exists rejected_reason text,
  add column if not exists rejected_at timestamptz,
  add column if not exists archive_reason text;

alter table opportunity_dossiers drop constraint if exists opportunity_dossiers_intent_check;
alter table opportunity_dossiers add constraint opportunity_dossiers_intent_check
  check (intent is null or intent in ('purchasing_intent', 'hiring', 'strategic_hypothesis', 'partner_channel'));

comment on column opportunity_dossiers.intent is
  'Deterministic label from the shared classifier. NULL means no source text to classify.';
comment on column opportunity_dossiers.intent_reasons is
  'Bounded matched evidence snippets backing the intent label.';
comment on column opportunity_dossiers.employment_signal is
  'True when the source reads like a paid role rather than a buying organisation.';
comment on column opportunity_dossiers.company_domain is
  'Normalized real company website host used for cross-source identity. Board hosts are excluded.';
comment on column opportunity_dossiers.rejected_reason is
  'Manager-controlled allowlisted rejection reason.';
comment on column opportunity_dossiers.archive_reason is
  'Why an automated sweep archived the row (currently only "stale").';

create index if not exists opportunity_dossiers_org_intent_idx
  on opportunity_dossiers (organization_id, intent);
create index if not exists opportunity_dossiers_org_company_domain_idx
  on opportunity_dossiers (organization_id, company_domain);

-- Backfill the stored classification already captured in context, then derive a
-- company domain only where the stored domain is the company's own site. Job
-- board hosts (remoteok.com, arbeitnow.ch, …) are deliberately not identities.
update opportunity_dossiers
set intent = lower(nullif(context->'discovery'->'intent'->>'classification', '')),
    intent_reasons = coalesce(
      (context->'discovery'->'intent'->'reasons'),
      '[]'::jsonb
    )
where intent is null
  and context->'discovery'->'intent'->>'classification' is not null;

update opportunity_dossiers
set company_domain = lower(regexp_replace(btrim(domain), '^www\.', '', 'i'))
where company_domain is null
  and domain is not null
  and btrim(domain) <> ''
  and coalesce(context->'discovery'->>'sourceKind', '') not in ('feed', 'ats');

-- ── Ideal customer profiles ──────────────────────────────────────────────────
create table if not exists relay_ideal_customer_profiles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  must_have jsonb not null default '{}'::jsonb,
  nice_to_have jsonb not null default '{}'::jsonb,
  negative jsonb not null default '{}'::jsonb,
  -- Percent 0..100; scoreIcp() returns 0..1 and is compared as score * 100.
  min_score integer not null default 20 check (min_score between 0 and 100),
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table relay_ideal_customer_profiles alter column min_score set default 20;

create unique index if not exists relay_ideal_customer_profiles_org_name_idx
  on relay_ideal_customer_profiles (organization_id, name);

alter table relay_ideal_customer_profiles enable row level security;

grant select, insert, update, delete on relay_ideal_customer_profiles to authenticated;

drop policy if exists relay_ideal_customer_profiles_select on relay_ideal_customer_profiles;
create policy relay_ideal_customer_profiles_select on relay_ideal_customer_profiles for select
  to authenticated
  using (organization_id = current_org_id());

drop policy if exists relay_ideal_customer_profiles_insert on relay_ideal_customer_profiles;
create policy relay_ideal_customer_profiles_insert on relay_ideal_customer_profiles for insert
  to authenticated
  with check (organization_id = current_org_id());

drop policy if exists relay_ideal_customer_profiles_update on relay_ideal_customer_profiles;
create policy relay_ideal_customer_profiles_update on relay_ideal_customer_profiles for update
  to authenticated
  using (
    organization_id = current_org_id()
    and (
      is_org_admin_or_owner()
      or exists (
        select 1
        from team_memberships m
        join teams t on t.id = m.team_id
        where m.person_id = current_rep_id()
          and m.membership_role = 'MANAGER'
          and m.active
          and t.organization_id = current_org_id()
      )
    )
  )
  with check (organization_id = current_org_id());

drop policy if exists relay_ideal_customer_profiles_delete on relay_ideal_customer_profiles;
create policy relay_ideal_customer_profiles_delete on relay_ideal_customer_profiles for delete
  to authenticated
  using (
    organization_id = current_org_id()
    and (
      is_org_admin_or_owner()
      or exists (
        select 1
        from team_memberships m
        join teams t on t.id = m.team_id
        where m.person_id = current_rep_id()
          and m.membership_role = 'MANAGER'
          and m.active
          and t.organization_id = current_org_id()
      )
    )
  );

comment on table relay_ideal_customer_profiles is
  'Configurable ideal-customer criteria. scoreIcp() is pure and bounded 0..1.';

-- One default profile per organization, idempotent.
insert into relay_ideal_customer_profiles
  (organization_id, name, must_have, nice_to_have, negative, min_score, enabled)
select
  o.id,
  'Relay default ICP',
  '{"keywords":["custom software","web app","web application","mobile app","platform","product operations","creator","integration","checkout","marketplace"],"capabilities":["react","next.js","typescript","node.js","python","postgres","supabase","api","design"]}'::jsonb,
  '{"keywords":["budget approved","funding","series","launch","scale","growth","remote"],"signals":["growth","funding"]}'::jsonb,
  '{"keywords":["we are hiring","join our team","apply now","full-time role","salary","equity","benefits","recruiter","vacancy","procurement specialist"]}'::jsonb,
  20,
  true
from organizations o
where not exists (
  select 1 from relay_ideal_customer_profiles p where p.organization_id = o.id
);
