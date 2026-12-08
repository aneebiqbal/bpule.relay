-- 20261212050000: V10.1 canonical accounts (companies).
--
-- One row per normalized company key, per organization. This is a derived
-- identity projection, not a second company writer: leads and opportunity
-- dossiers remain the source of truth, and this table is populated from them
-- idempotently. Cmd-K's Accounts group and the /accounts surfaces read it.
--
-- `company_key` matches the leads.company_key generated column exactly
-- (lower(regexp_replace(name, '[^a-z0-9]', '', 'gi'))), so a lead and a dossier
-- for the same company collapse to one row instead of duplicating it.

create table if not exists companies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  domain text,
  company_key text not null,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);

create unique index if not exists companies_org_key_unique
  on companies (organization_id, company_key);
create index if not exists companies_org_last_seen_idx
  on companies (organization_id, last_seen desc);

alter table companies enable row level security;

grant select on companies to authenticated;

drop policy if exists companies_select on companies;
create policy companies_select on companies for select
  to authenticated
  using (organization_id = current_org_id());

comment on table companies is
  'Canonical per-org company identity, derived idempotently from leads and opportunity dossiers. Not a company writer.';

-- ─── Population: leads ───────────────────────────────────────────────────────
-- Idempotent: the unique (organization_id, company_key) index is the conflict
-- target, so a re-run refreshes timestamps and never creates a second row.
-- Name choice is deterministic: most recent lead, then longest, then lexical.

insert into companies (organization_id, name, domain, company_key, first_seen, last_seen)
select
  organization_id,
  (array_agg(company order by created_at desc nulls last, length(company) desc, company))[1] as name,
  null,
  company_key,
  min(created_at),
  max(created_at)
from leads
where company_key is not null
  and nullif(btrim(company), '') is not null
group by organization_id, company_key
on conflict (organization_id, company_key) do update
set name = case
      when length(excluded.name) > length(companies.name) then excluded.name
      else companies.name
    end,
  first_seen = least(companies.first_seen, excluded.first_seen),
  last_seen = greatest(companies.last_seen, excluded.last_seen);

-- ─── Population: opportunity dossiers ────────────────────────────────────────
-- Dossier-only companies are most of the company knowledge; without them the
-- account surfaces only know companies that already became leads. The key is
-- the normalized company name (matching leads.company_key) when present, and
-- the normalized domain otherwise, so a dossier never duplicates a lead.

with dossier_companies as (
  select
    organization_id,
    nullif(btrim(coalesce(nullif(btrim(company_name), ''), nullif(btrim(company_domain), ''))), '') as name,
    nullif(btrim(company_domain), '') as domain,
    case
      when nullif(btrim(company_name), '') is not null
        then lower(regexp_replace(btrim(company_name), '[^a-z0-9]', '', 'gi'))
      else lower(regexp_replace(btrim(company_domain), '[^a-z0-9]', '', 'gi'))
    end as company_key,
    created_at
  from opportunity_dossiers
  where nullif(btrim(coalesce(company_name, company_domain)), '') is not null
)
insert into companies (organization_id, name, domain, company_key, first_seen, last_seen)
select
  organization_id,
  (array_agg(name order by created_at desc nulls last, length(name) desc, name))[1] as name,
  (array_agg(domain order by domain))[1] as domain,
  company_key,
  min(created_at),
  max(created_at)
from dossier_companies
where company_key <> ''
group by organization_id, company_key
on conflict (organization_id, company_key) do update
set name = case
      when companies.name is null or length(excluded.name) > length(companies.name) then excluded.name
      else companies.name
    end,
  domain = coalesce(excluded.domain, companies.domain),
  first_seen = least(companies.first_seen, excluded.first_seen),
  last_seen = greatest(companies.last_seen, excluded.last_seen);
