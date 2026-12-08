-- 20261213000000: V10.2 sender identity review.
--
-- A rep can manually confirm an inbound participant, correct a wrong sender
-- attribution, or mark an identity conflict unresolved. Every decision is
-- audited in `sender_confirmations`; the message row carries only the resulting
-- state (who decided, and when). No provider receipt is ever synthesized: a
-- manual decision is recorded as evidenceSource='manual_confirmation', and the
-- provenance resolver labels it accordingly.

create table if not exists public.sender_confirmations (
  id bigint generated always as identity primary key,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  message_id uuid not null references public.messages(id) on delete cascade,
  lead_id uuid not null references public.leads(id) on delete cascade,
  action text not null check (action in ('CONFIRMED_PARTICIPANT', 'CORRECTED_ATTRIBUTION', 'MARKED_UNRESOLVED')),
  actor_rep_id uuid not null references public.reps(id),
  evidence jsonb not null default '{}'::jsonb,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists sender_confirmations_lead_idx
  on public.sender_confirmations (organization_id, lead_id);
create index if not exists sender_confirmations_message_idx
  on public.sender_confirmations (organization_id, message_id, created_at desc);

alter table public.sender_confirmations enable row level security;

grant select, insert on public.sender_confirmations to authenticated;

drop policy if exists sender_confirmations_select on public.sender_confirmations;
create policy sender_confirmations_select on public.sender_confirmations
  for select to authenticated
  using (organization_id = current_org_id());

drop policy if exists sender_confirmations_insert on public.sender_confirmations;
create policy sender_confirmations_insert on public.sender_confirmations
  for insert to authenticated
  with check (organization_id = current_org_id());

comment on table public.sender_confirmations is
  'Audit trail for manual sender-identity review: participant confirmation, attribution correction, unresolved conflicts. Never a provider receipt.';

-- Message-level outcome of a manual review. Nullable: null means no manual
-- decision. A non-null sender_confirmed_at is always a human decision, so the
-- provenance resolver can label it 'manual_confirmation' instead of a provider
-- record. It never invents a historical sender or a delivery receipt.
alter table public.messages
  add column if not exists sender_confirmed_at timestamptz,
  add column if not exists sender_confirmed_by uuid references public.reps(id) on delete set null;

create index if not exists messages_sender_confirmed_idx
  on public.messages (organization_id, sender_confirmed_at) where sender_confirmed_at is not null;
