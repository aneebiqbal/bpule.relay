-- ============================================================================
-- V14.2: canonical commercial event lifecycle.
--
-- The commercial lifecycle is an append-only action_events trail. Meetings,
-- proposals, negotiation, deferral and commercial values each get their own
-- event type so a report can distinguish a proposed meeting from a completed
-- one, a prepared proposal from a sent one, and an agreed value from an
-- invoiced or collected one.
--
-- Additive only: the action_events CHECK is recreated with the new types and
-- existing rows are untouched. Invoiced value is a new column on the existing
-- client_contracts row; agreed (budget_earned) and collected
-- (collected_amount) stay separate, as do their currencies and timestamps.
--
-- Reversible:
--   alter table client_contracts drop column if exists invoiced_amount;
--   alter table client_contracts drop column if exists invoiced_currency;
--   alter table client_contracts drop column if exists invoiced_at;
--   alter table client_contracts drop column if exists invoiced_by;
--   -- then re-run the pre-V14.2 action_events CHECK (see git history).
-- ============================================================================

alter table action_events drop constraint if exists action_events_action_type_check;

alter table action_events add constraint action_events_action_type_check
  check (action_type in (
    'LEAD_EXTRACTED','CONNECTION_PREPARED','CONNECTION_SENT','DM_PREPARED','DM_SENT',
    'FOLLOWUP_SENT','REPLY_SENT','REPLY_RECEIVED','LEAD_REFERRED','PROFILE_RECOMMENDED',
    'UPWORK_JOB_EXTRACTED','UPWORK_JOB_SAVED','UPWORK_PROPOSAL_PREPARED','UPWORK_APPLIED',
    'UPWORK_APPLICATION_SUBMITTED','UPWORK_FOLLOWUP_SENT','UPWORK_CLIENT_REPLIED',
    'UPWORK_INTERVIEW','UPWORK_WON','UPWORK_LOST','UPWORK_ARCHIVED','UPWORK_DELETED',
    'OPPORTUNITY_CREATED','MEETING_PROPOSED','MEETING_BOOKED','MEETING_RESCHEDULED',
    'MEETING_COMPLETED','MEETING_CANCELLED','MEETING_NO_SHOW',
    'PROPOSAL_PREPARED','PROPOSAL_SENT','NEGOTIATION_STARTED','OPPORTUNITY_DEFERRED',
    'CLIENT_WON','CONTRACT_INVOICED','REVENUE_COLLECTED','LEAD_LOST','LEAD_ARCHIVED',
    'RECOMMENDATION_SHOWN','RECOMMENDATION_ACTED','PROSPECT_DISCOVERED',
    'PROSPECT_QUALIFIED','EMAIL_ENRICHED','EMAIL_VERIFIED','EMAIL_SENT',
    'LEAD_PROFILE_ASSIGNED','LEAD_PROFILE_CHANGED','LEAD_REASSIGNED',
    'LEAD_REOPENED'
  ));

comment on constraint action_events_action_type_check on action_events is
  'Append-only commercial execution events. Meeting, proposal and negotiation lifecycle types are distinct; value types (agreed/invoiced/collected) are never inferred from one another.';

-- Invoiced value: money the client was billed. Distinct from the agreed
-- contract value and from collected revenue; a null here means no invoice has
-- been recorded, which is reported as missing rather than zero.
alter table client_contracts
  add column if not exists invoiced_amount numeric,
  add column if not exists invoiced_currency text,
  add column if not exists invoiced_at timestamptz,
  add column if not exists invoiced_by uuid references reps(id) on delete set null;

comment on column client_contracts.invoiced_amount is
  'Invoiced value actually billed to the client. Separate from agreed (budget_earned) and collected (collected_amount).';
comment on column client_contracts.invoiced_currency is
  'ISO 4217 currency of the invoiced value.';
comment on column client_contracts.invoiced_at is
  'When the invoice was issued. Separate from recorded_at (when the row was recorded).';
comment on column client_contracts.invoiced_by is
  'Rep who recorded the invoice. Append-only audit actor.';
