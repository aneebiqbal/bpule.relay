-- V15 unified task assignment.
--
-- One operational task store (`assigned_tasks`) gains the fields the unified
-- workspace needs: quantity targets/progress, follow-up reminders, recurrence
-- identity, and a reusable template table. Additive only — no existing row is
-- rewritten and no historical completion is touched.
--
-- Recurrence idempotency: `recurrence_key` is a stable
-- `<template>:<businessDate>:<rep>` value with a unique partial index, so two
-- runs on the same day can never create the same occurrence twice.

-- Reusable daily templates. A template is a shape, never a task: instantiating
-- it writes real `assigned_tasks` rows, so there is no second task store.
create table if not exists task_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  name text not null,
  kind text not null check (kind in (
    'ADMIN', 'REVIEW', 'CALL', 'RESEARCH', 'PREPARE_PROPOSAL',
    'CUSTOM', 'REQUEST_UPDATE', 'FOLLOW_UP'
  )),
  title text not null,
  description text,
  priority text not null default 'NORMAL'
    check (priority in ('LOW', 'NORMAL', 'HIGH', 'CRITICAL')),
  quantity_target integer check (quantity_target is null or quantity_target >= 0),
  recurrence text not null default 'NONE'
    check (recurrence in ('NONE', 'DAILY', 'WEEKDAYS')),
  assignee_rep_ids uuid[] not null default '{}',
  profile_id uuid,
  revenue_identity_id uuid,
  lead_id uuid,
  due_offset_days integer not null default 1 check (due_offset_days >= 0),
  active boolean not null default true,
  created_by_rep_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists task_templates_org_active_idx
  on task_templates (organization_id, active);

alter table task_templates enable row level security;

drop policy if exists task_templates_select on task_templates;
create policy task_templates_select on task_templates for select
  to authenticated using (organization_id = current_org_id());

drop policy if exists task_templates_insert on task_templates;
create policy task_templates_insert on task_templates for insert
  to authenticated with check (
    organization_id = current_org_id()
    and created_by_rep_id = current_rep_id()
  );

drop policy if exists task_templates_update on task_templates;
create policy task_templates_update on task_templates for update
  to authenticated using (organization_id = current_org_id())
  with check (organization_id = current_org_id());

alter table assigned_tasks add column if not exists quantity_target integer
  check (quantity_target is null or quantity_target >= 0);
alter table assigned_tasks add column if not exists quantity_completed integer not null default 0
  check (quantity_completed >= 0);
alter table assigned_tasks add column if not exists reminder_at timestamptz;
alter table assigned_tasks add column if not exists recurrence_key text;
alter table assigned_tasks add column if not exists recurrence_template_id uuid
  references task_templates(id) on delete set null;

-- The idempotency guarantee. Partial so ordinary tasks keep a null key.
create unique index if not exists assigned_tasks_recurrence_key
  on assigned_tasks (organization_id, recurrence_key)
  where recurrence_key is not null;

create index if not exists assigned_tasks_reminder_idx
  on assigned_tasks (reminder_at)
  where reminder_at is not null and status in ('OPEN', 'IN_PROGRESS', 'WAITING');

-- Audit types for the new edit/generate/duplicate paths. Historical events are
-- never rewritten; these are additive enum values only.
alter table task_events drop constraint if exists task_events_event_type_check;
alter table task_events add constraint task_events_event_type_check
  check (event_type in (
    'TASK_CREATED',
    'TASK_ASSIGNED',
    'TASK_REASSIGNED',
    'TASK_STARTED',
    'TASK_COMPLETED',
    'TASK_CANCELLED',
    'TASK_RESCHEDULED',
    'TASK_WAITING',
    'TASK_REOPENED',
    'TASK_TRANSFER_REQUESTED',
    'TASK_TRANSFER_APPROVED',
    'TASK_TRANSFER_DECLINED',
    'TASK_TRANSFER_CANCELLED',
    'TASK_EDITED',
    'TASK_TARGET_CHANGED',
    'TASK_PROGRESS_CHANGED',
    'TASK_DUPLICATED',
    'TASK_RECURRENCE_GENERATED'
  ));
