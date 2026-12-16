-- ============================================================================
-- Upwork OS — historical lifecycle recovery audit.
--
-- The missing upwork_applications UPDATE policy meant client-reply / interview
-- / won / lost timestamps were silently dropped before 2026-12-16. This table
-- records the before-image of every recovery so a mutation is reversible and
-- auditable. It stores no business data and never invents a timestamp.
-- ============================================================================

begin;

create table if not exists upwork_os_lifecycle_recovery (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  application_id uuid not null references upwork_applications(id) on delete cascade,
  field text not null check (field in ('first_reply_at','interview_at','won_at','lost_at')),
  before_value timestamptz,
  after_value timestamptz,
  provenance jsonb not null default '{}'::jsonb,
  source_message_id uuid,
  source_event_id uuid,
  applied_at timestamptz not null default now(),
  rolled_back_at timestamptz,
  unique (application_id, field)
);
create index if not exists upwork_os_lifecycle_recovery_org_idx on upwork_os_lifecycle_recovery (organization_id, applied_at desc);

alter table public.upwork_os_lifecycle_recovery enable row level security;
drop policy if exists "upwork_os_select" on public.upwork_os_lifecycle_recovery;
create policy "upwork_os_select" on public.upwork_os_lifecycle_recovery for select to authenticated using (organization_id = current_org_id());
drop policy if exists "upwork_os_insert" on public.upwork_os_lifecycle_recovery;
create policy "upwork_os_insert" on public.upwork_os_lifecycle_recovery for insert to authenticated with check (organization_id = current_org_id());
drop policy if exists "upwork_os_update" on public.upwork_os_lifecycle_recovery;
create policy "upwork_os_update" on public.upwork_os_lifecycle_recovery for update to authenticated using (organization_id = current_org_id()) with check (organization_id = current_org_id());
drop policy if exists "upwork_os_delete" on public.upwork_os_lifecycle_recovery;
create policy "upwork_os_delete" on public.upwork_os_lifecycle_recovery for delete to authenticated using (organization_id = current_org_id());

commit;
