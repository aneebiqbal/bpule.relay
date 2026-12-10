-- Read-only production operations diagnostic for the Relay PostgreSQL cluster.
--
-- Run through the authorized manual-dispatch "Relay DB Diagnostic" workflow
-- (.github/workflows/relay-diag.yml) or directly on the VPS:
--
--   psql "$RELAY_PITR_DSN" -P pager=off -f scripts/release/diag.sql
--
-- This file is strictly read-only: SELECT/SHOW only. It contains no
-- INSERT/UPDATE/DELETE/DROP/ALTER/CREATE/TRUNCATE, and pitr-measure.sh refuses
-- to execute it if a write statement appears.

\echo '=== IDENTITY ==='
select current_user, session_user, current_database(), version();

\echo '=== RECOVERY / ARCHIVING SETTINGS ==='
show archive_mode;
show wal_level;
show archive_command;
show archive_timeout;
show max_wal_size;
show checkpoint_timeout;
select pg_is_in_recovery();

\echo '=== SIZE ==='
select pg_size_pretty(pg_database_size(current_database())) as db_size;
select pg_size_pretty(pg_wal_lsn_diff(pg_current_wal_lsn(), '0/0')) as wal_bytes_since_init;

\echo '=== ARCHIVER ==='
select archived_count, failed_count, last_archived_wal, last_archived_time,
       last_failed_wal, last_failed_time, stats_reset
from pg_stat_archiver;

\echo '=== REPLICATION SLOTS ==='
select slot_name, plugin, slot_type, active, restart_lsn
from pg_replication_slots order by slot_name;

\echo '=== BUDGET LEDGER HEALTH (durable AI budgets) ==='
select status, count(*) as rows, sum(actual_micro_usd) as actual_micro_usd, max(created_at) as latest
from relay_ai_budget_reservation group by status order by status;

select count(*) as expired_holds
from relay_ai_budget_reservation where status = 'reserved' and expires_at < now();

select feature, status, count(*) as n
from relay_ai_budget_reservation
where created_at > now() - interval '24 hours'
group by feature, status order by feature, status;

\echo '=== SERVICE-ROLE BUDGET PERMISSIONS ==='
select
  has_function_privilege('relay_service','public.relay_ai_budget_reserve(uuid,bigint,bigint,bigint,bigint,boolean,text,text,integer)','EXECUTE') as service_reserve,
  has_function_privilege('relay_service','public.relay_ai_budget_settle(uuid,bigint,text,text)','EXECUTE') as service_settle,
  has_function_privilege('relay_service','public.relay_ai_budget_release(uuid)','EXECUTE') as service_release,
  has_function_privilege('relay_service','public.relay_ai_budget_status(uuid,bigint,bigint,bigint)','EXECUTE') as service_status,
  has_function_privilege('relay_service','public.relay_ai_budget_recover(uuid)','EXECUTE') as service_recover,
  has_function_privilege('relay_app','public.relay_ai_budget_reserve(uuid,bigint,bigint,bigint,bigint,boolean,text,text,integer)','EXECUTE') as app_reserve;
