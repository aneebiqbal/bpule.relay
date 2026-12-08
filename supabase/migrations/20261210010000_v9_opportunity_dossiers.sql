-- 20261210010000: Relay V9 — opportunity dossiers.
--
-- One dossier consolidates every discovery / research / scoring signal about a
-- company into an actionable opportunity. It is the staging authority between
-- discovery and a lead: nothing here is a lead until a human converts it, and
-- conversion goes through the canonical store.createLead path.
--
-- Every field is traceable to stored evidence. potential_value_basis exists so
-- an estimate can never be rendered as verified revenue.

create table if not exists opportunity_dossiers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  dedupe_key text not null,
  source text not null check (source in ('upwork', 'discovery', 'manual', 'import')),
  source_ref text,
  company_name text,
  domain text,
  title text,
  context jsonb not null default '{}',
  signals jsonb not null default '[]',
  evidence jsonb not null default '[]',
  service_fit jsonb not null default '{}',
  decision_makers jsonb not null default '[]',
  risks jsonb not null default '[]',
  contradictions jsonb not null default '[]',
  urgency text not null default 'UNKNOWN' check (urgency in ('URGENT', 'CURRENT', 'WEAK', 'NONE', 'UNKNOWN')),
  potential_value text,
  potential_value_basis text not null default 'UNKNOWN' check (potential_value_basis in ('UNKNOWN', 'ESTIMATE', 'VERIFIED')),
  recommended_action text,
  confidence text not null default 'LOW' check (confidence in ('HIGH', 'MEDIUM', 'LOW')),
  status text not null default 'OPEN' check (status in ('OPEN', 'QUALIFIED', 'CONVERTED', 'ARCHIVED')),
  converted_lead_id uuid references leads(id),
  freshness jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, dedupe_key)
);

create index if not exists opportunity_dossiers_org_status_idx
  on opportunity_dossiers (organization_id, status);
create index if not exists opportunity_dossiers_org_urgency_idx
  on opportunity_dossiers (organization_id, urgency);
create index if not exists opportunity_dossiers_org_created_idx
  on opportunity_dossiers (organization_id, created_at desc);

alter table opportunity_dossiers enable row level security;

-- Caller-session writes (the app writes through createServerSupabase, not the
-- service role), so the table needs the same grants as the other org tables.
grant select, insert, update, delete on opportunity_dossiers to authenticated;

-- Org members read. Insert is open to any member (manual create is a member
-- action). Update/delete are admin/owner or an active team manager in the org.
drop policy if exists opportunity_dossiers_select on opportunity_dossiers;
create policy opportunity_dossiers_select on opportunity_dossiers for select
  to authenticated
  using (organization_id = current_org_id());

drop policy if exists opportunity_dossiers_insert on opportunity_dossiers;
create policy opportunity_dossiers_insert on opportunity_dossiers for insert
  to authenticated
  with check (organization_id = current_org_id());

drop policy if exists opportunity_dossiers_update on opportunity_dossiers;
create policy opportunity_dossiers_update on opportunity_dossiers for update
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

drop policy if exists opportunity_dossiers_delete on opportunity_dossiers;
create policy opportunity_dossiers_delete on opportunity_dossiers for delete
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

comment on table opportunity_dossiers is
  'Actionable opportunity dossiers. Staging only — a dossier becomes a lead through the convert path, never by direct insert.';
