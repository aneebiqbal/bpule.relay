-- ============================================================================
-- V13.1: feedback reason category (LearningCategory) on message_feedback.
--
-- Additive only. Legacy rows keep category = null; a new rep flag picks one of
-- the ten communication-preference categories from RELAY_V13.1_CONTRACT.md §2.
-- The approved alternative is what Agent 2's learning module records, scoped to
-- this category.
-- ============================================================================

alter table message_feedback
  add column if not exists category text;

alter table message_feedback drop constraint if exists message_feedback_category_check;
alter table message_feedback add constraint message_feedback_category_check
  check (category is null or category in (
    'wrong_identity',
    'wrong_company',
    'generic',
    'poor_relevance',
    'unsupported_claim',
    'missed_opportunity',
    'unnecessary_pitch',
    'incorrect_tone',
    'excessive_length',
    'incorrect_next_action'
  ));

comment on column message_feedback.category is
  'Rep''s reason category (LearningCategory). Null on legacy rows; a manager approval records it as a bounded communication preference.';
