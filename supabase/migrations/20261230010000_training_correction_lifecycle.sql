-- ============================================================================
-- Coaching correction lifecycle — append-only history.
--
-- training_progress stays the current state (one row per rep/exercise); this
-- table keeps every submission, review, coaching flag and improvement
-- verification with its actor, so a correction is never overwritten and the
-- manager who verified it is always attributable.
--
-- Additive only. Reversible: drop table public.training_progress_events;
-- ============================================================================

create table if not exists public.training_progress_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  rep_id uuid not null references reps(id) on delete cascade,
  exercise_id text not null,
  event_type text not null check (event_type in ('submitted','reviewed','needs_coaching','verified')),
  from_status text,
  to_status text,
  score integer check (score between 0 and 100),
  feedback text,
  actor_id uuid references reps(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists training_progress_events_rep_exercise_idx
  on training_progress_events (organization_id, rep_id, exercise_id, created_at desc);
create index if not exists training_progress_events_org_idx
  on training_progress_events (organization_id, created_at desc);

alter table public.training_progress_events enable row level security;

drop policy if exists tpe_select on public.training_progress_events;
create policy tpe_select on public.training_progress_events
  for select to authenticated
  using (
    organization_id = (select organization_id from reps where id = public.current_rep_id())
    or public.is_admin()
  );

-- A rep records their own submissions; a manager records reviews and
-- verifications. The actor must be the caller (or an admin acting for them).
drop policy if exists tpe_insert on public.training_progress_events;
create policy tpe_insert on public.training_progress_events
  for insert to authenticated
  with check (
    organization_id = (select organization_id from reps where id = public.current_rep_id())
    and actor_id = public.current_rep_id()
  );

comment on table public.training_progress_events is
  'Append-only coaching correction history: submissions, manager reviews, coaching flags and improvement verifications.';
