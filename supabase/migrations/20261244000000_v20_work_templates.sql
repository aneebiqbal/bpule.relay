-- RELAY V20.4 — organization-scoped reusable work templates.
--
-- A template is a SHAPE, never a requirement: it stores a named set of channel
-- lanes (activity, quantity, recurrence, evidence policy, review policy) and
-- applies through the canonical `saveWorkSetup` writer, so an applied template
-- materializes the same `daily_target_plans` / `daily_plan_allocations` rows a
-- hand-built Work Setup would. Applying the same request twice is therefore a
-- no-op, not a duplicate.
--
-- `lanes` is JSONB because a template is a configuration document, not a
-- second requirement store; the applied rows are the only truth.

create table if not exists work_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  description text,
  -- Optional default channel. An apply may target any identity; this only
  -- pre-selects one in the admin workspace.
  channel_id uuid references execution_channels(id) on delete set null,
  lanes jsonb not null default '[]'::jsonb,
  archived_at timestamptz,
  created_by uuid references reps(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint work_templates_name_not_blank check (length(btrim(name)) > 0)
);

-- One live name per organization. An archived template frees its name, so a
-- replacement can be created without renaming the old one first.
create unique index if not exists work_templates_org_name_uniq
  on work_templates (organization_id, name) where archived_at is null;

create index if not exists work_templates_org_idx
  on work_templates (organization_id, archived_at);

alter table work_templates enable row level security;

drop policy if exists "wt_select" on work_templates;
create policy "wt_select" on work_templates
  for select to authenticated using (organization_id = current_org_id());

drop policy if exists "wt_insert" on work_templates;
create policy "wt_insert" on work_templates
  for insert to authenticated with check (organization_id = current_org_id() and is_org_admin());

drop policy if exists "wt_update" on work_templates;
create policy "wt_update" on work_templates
  for update to authenticated
  using (organization_id = current_org_id() and is_org_admin())
  with check (organization_id = current_org_id() and is_org_admin());

drop policy if exists "wt_delete" on work_templates;
create policy "wt_delete" on work_templates
  for delete to authenticated using (organization_id = current_org_id() and is_org_admin());

comment on table work_templates is
  'Reusable, organization-scoped work shapes. Applying one calls the canonical Work Setup writer; the template itself never stores requirements.';
