-- V10.1: the canonical sales outcome taxonomy writes stages the outcomes.stage
-- CHECK rejected (won, qualified_opportunity, meeting, proposal,
-- positive_commercial_reply, connection_accepted, no_response, negative, lost,
-- deferred, do_not_contact). The store insert was wrapped in try/catch, so every
-- non-legacy outcome was silently dropped. Widen the constraint and keep the
-- legacy values for existing rows.
alter table outcomes drop constraint if exists outcomes_stage_check;
alter table outcomes add constraint outcomes_stage_check check (
  stage in (
    'won', 'qualified_opportunity', 'meeting', 'proposal',
    'positive_commercial_reply', 'connection_accepted', 'no_response',
    'negative', 'lost', 'deferred', 'do_not_contact',
    'replied', 'read', 'check', 'slice', 'close', 'standing'
  )
);
