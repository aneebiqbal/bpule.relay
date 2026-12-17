-- The operational planner schedules EXECUTE_RECOVERY once per business day and
-- the worker handles it, but the job-kind CHECK predates the kind, so every
-- planning pass threw and the outbox drained nothing. Widen the allowed set;
-- no existing row changes and nothing is deleted.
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
    'DAILY_GROWTH_CYCLE',
    'EXECUTE_RECOVERY'
  ));

comment on constraint operational_jobs_job_kind_check on operational_jobs is
  'Allowed operational job kinds; EXECUTE_RECOVERY is the daily recovery-execution pass.';
