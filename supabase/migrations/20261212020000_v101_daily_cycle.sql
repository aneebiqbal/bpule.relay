-- ============================================================================
-- V10.1 Daily Growth Cycle — one orchestrated operating cycle per business day.
--
--   DAILY_GROWTH_CYCLE  planned once per org per business day by the existing
--                       operational planner, executed by the existing worker.
--
-- No new scheduler and no new table: the cycle is a job kind whose result jsonb
-- carries the per-step checkpoints, so the outbox stays the single source of
-- truth for execution history.
-- ============================================================================

alter table operational_jobs drop constraint if exists operational_jobs_job_kind_check;
alter table operational_jobs add constraint operational_jobs_job_kind_check
  check (job_kind in (
    'OPEN_DAY',
    'EVALUATE_REP_DAY',
    'EMIT_WARNING',
    'EMIT_ESCALATION',
    'CLOSE_MISSED_DAY',
    'PREPARE_CARRYOVER',
    'EVALUATE_FOLLOWUP',
    'ENQUEUE_EMAIL',
    'SYNC_MAILBOX',
    'SEND_EMAIL',
    'SEND_FOLLOWUP',
    'PROCESS_INBOUND_EMAIL',
    'RETRY_EMAIL',
    'DISCOVER_PROSPECTS',
    'CONTENT_RESEARCH',
    'EXECUTIVE_BRIEF',
    'BRAIN_DIGEST',
    'DAILY_GROWTH_CYCLE'
  ));

comment on constraint operational_jobs_job_kind_check on operational_jobs is
  'Allowed operational job kinds; DAILY_GROWTH_CYCLE is the V10.1 orchestrated daily cycle.';
