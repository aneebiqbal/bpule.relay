\echo '=== COLS ==='
select table_name||'.'||column_name||' '||data_type
from information_schema.columns
where table_schema='public'
and table_name in ('messages','conversation_states','leads','upwork_jobs','upwork_applications','upwork_proposal_versions','outcomes','relay_ai_budget_reservation','voice_profiles','daily_actions','action_events','edit_learning','feedback','reps','organizations','discovery_sources','job_applications','company_products','products','relay_ai_budget_day','relay_ai_budget_ledger')
order by table_name, ordinal_position;
\echo '=== MSG AGG ==='
select json_build_object(
 'total', count(*),
 'by_dir', (select json_object_agg(direction,n) from (select direction, count(*) n from messages group by direction) s),
 'by_type', (select json_object_agg(type,n) from (select type, count(*) n from messages group by type) s),
 'by_status', (select json_object_agg(status,n) from (select status, count(*) n from messages group by status) s),
 'date_min', min(created_at), 'date_max', max(created_at),
 'outbound_sent', count(*) filter (where direction='outbound' and sent_text is not null),
 'outbound_draft_only', count(*) filter (where direction='outbound' and sent_text is null)
)::text from messages;
\echo '=== MSG BY WEEK ==='
select date_trunc('week',created_at)::date wk, direction, type, count(*) n
from messages group by 1,2,3 order by 1,2,3;
\echo '=== TOP REPEATED OUTBOUND BODIES ==='
select count(*) n, left(regexp_replace(coalesce(nullif(sent_text,''),draft_text),'\s+',' ','g'),90) body
from messages where direction='outbound'
group by 2 having count(*)>1 order by 1 desc limit 25;
\echo '=== CONV STATES ==='
select json_build_object('n',count(*),'stages',(select json_object_agg(stage,n) from (select stage,count(*) n from conversation_states group by stage) s),'with_draft',count(*) filter (where composer_draft is not null),'with_identity',count(*) filter (where recipient_identity is not null))::text from conversation_states;
\echo '=== STYLE CARDS ==='
select p.id, r.name rep, p.style_card->>'greeting' greeting, p.style_card->>'tone' tone, p.calibrated_at::date cal
from voice_profiles p left join reps r on r.id=p.rep_id order by p.id;
\echo '=== OUTCOMES ==='
select * from outcomes order by created_at desc limit 40;
\echo '=== BUDGET ==='
select json_build_object('reservations',(select count(*) from relay_ai_budget_reservation),'by_status',(select json_object_agg(status,n) from (select status,count(*) n from relay_ai_budget_reservation group by status) s),'day_rows',(select count(*) from relay_ai_budget_day),'ledger_rows',(select count(*) from relay_ai_budget_ledger))::text;
