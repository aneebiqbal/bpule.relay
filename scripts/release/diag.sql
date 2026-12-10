\echo '=== upwork_messages ==='
select type, count(*) n from upwork_messages group by 1 order by 2 desc;

\echo '=== upwork greeting classification ==='
with g as (
  select m.id, m.type, m.created_at,
    coalesce(nullif(m.draft_text,''), m.sent_text, m.body) body,
    j.client_name client_name, j.title job_title
  from upwork_messages m
  left join upwork_jobs j on j.id = m.job_id
), x as (
  select *,
    lower(substring(body from '(?i)^\s*(?:hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day))\s+([A-Za-z''-]+)')) token,
    lower(split_part(regexp_replace(coalesce(nullif(client_name,''),''),'^[Dd]r\.?\s+',''), ' ', 1)) recip_first
  from g
)
select count(*) n,
  count(*) filter (where token <> '' and token = recip_first) recipient_ok,
  count(*) filter (where token <> '' and token <> recip_first) wrong_or_other,
  count(*) filter (where token is null or token = '') no_name
from x;

\echo '=== upwork_messages columns ==='
select column_name||':'||data_type from information_schema.columns
where table_schema='public' and table_name='upwork_messages' order by ordinal_position;

\echo '=== preview trigger funcs ==='
select routine_name, routine_type from information_schema.routines
where routine_schema='public' and routine_name ~* 'preview|message' order by 1 limit 20;
