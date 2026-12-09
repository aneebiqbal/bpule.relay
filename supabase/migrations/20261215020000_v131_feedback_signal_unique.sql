-- ============================================================================
-- V13.1: one human-preference flag AND one recorded business outcome per
-- message, without either overwriting the other.
--
-- V13 created message_feedback with a blanket unique (organization_id,
-- message_id) while reserving signal_type = BUSINESS_OUTCOME for the
-- outcome-learning writer. A message that is both weakly written AND later won
-- could therefore hold only one row: the second write would collide with (or
-- upsert over) the human flag. Scope the dedupe key to the signal type, so the
-- human judgement and the recorded outcome coexist one-per-message.
--
-- No second outcome table: real won/lost results still live on leads,
-- conversation_states and client_contracts. This migration only stops the
-- audit table from being the place where a business result can silently
-- replace a human preference.
-- ============================================================================

alter table message_feedback
  drop constraint if exists message_feedback_organization_id_message_id_key;

create unique index if not exists message_feedback_org_message_signal_idx
  on message_feedback (organization_id, message_id, signal_type);

comment on column message_feedback.signal_type is
  'HUMAN_PREFERENCE = a rep/manager judgement (at most one per message). BUSINESS_OUTCOME = a recorded won/lost/replied result (at most one per message). Never derive one from the other.';
