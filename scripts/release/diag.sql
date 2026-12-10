\echo '=== TABLES BY ROWS ==='
select relname, n_live_tup, pg_size_pretty(pg_total_relation_size(relid)) sz
from pg_stat_user_tables
where schemaname='public'
order by n_live_tup desc
limit 140;
\echo '=== KEY TABLE COLUMNS ==='
select table_name, string_agg(column_name || ':' || data_type, ', ' order by ordinal_position) cols
from information_schema.columns
where table_schema='public'
and table_name in ('messages','conversation_states','leads','reps','voice_profiles','organizations','opportunities','commercial_outcomes','upwork_jobs','upwork_proposals','company_products','products','communication_preferences','relay_ai_budget_holds','relay_ai_budget_ledger','feedback','review_tasks','action_ledger','daily_actions','discovery_sources','job_applications','accounts','revenue_identities')
group by table_name
order by table_name;
