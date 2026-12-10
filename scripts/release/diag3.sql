\tuples_only on
\pset format unaligned
\echo '=== TASK TABLES ==='
select table_name from information_schema.tables where table_schema='public' and table_name like '%task%';
\echo '=== ACTION EVENT TYPES ==='
select action_type||'|'||coalesce(execution_status,'')||'|'||count(*)||'|'||max(occurred_at) from action_events group by 1,2 order by 1,2;
\echo '=== ACTION EVENTS MEETING/WON ==='
select json_build_object('lead',lead_id,'type',action_type,'actor',actor_id,'status',execution_status,'at',occurred_at,'key',idempotency_key)
from action_events where action_type in ('MEETING_BOOKED','CLIENT_WON','PROPOSAL_SENT');
\echo '=== UPWORK JOBS ==='
select json_build_object('id',j.id,'title',left(j.title,120),'budget',j.budget,'budget_type',j.budget_type,'budget_min',j.budget_min,'budget_max',j.budget_max,'hourly_min',j.hourly_rate_min,'hourly_max',j.hourly_rate_max,'required_skills',j.required_skills,'status',j.status,'score',j.score,'canonical_score',j.canonical_score,'verdict',j.verdict,'scored_at',j.scored_at,'org',j.organization_id,'created',j.created_at,'desc_len',length(coalesce(j.description,'')))
from upwork_jobs j order by j.created_at;
\echo '=== UPWORK APPLICATIONS ==='
select json_build_object('id',a.id,'job_id',a.job_id,'person_profile_id',a.person_profile_id,'org',a.organization_id,'fit_score',a.fit_score,'fit_reason',left(coalesce(a.fit_reason,''),200),'risks',a.risks,'status',a.status,'created',a.created_at,'proposal_len',length(coalesce(a.proposal_text,'')),'submitted_at',a.submitted_at,'first_reply_at',a.first_reply_at,'latest_reply_at',a.latest_reply_at,'interview_at',a.interview_at,'won_at',a.won_at,'connects_spent',a.connects_spent)
from upwork_applications a order by a.created_at;
\echo '=== UPWORK EXTRACTION FAILURES ==='
select json_build_object('error',left(coalesce(error,''),300),'at',created_at,'org',organization_id,'model',model_used)
from relay_ai_budget_reservation where feature='upwork_extraction' and status='failed';
\echo '=== ALL LEADS IDENTITY ==='
select json_build_object('id',l.id,'company',l.company,'contact_name',l.contact_name,'title',l.contact_title,'status',l.status,'created',l.created_at)
from leads l order by l.created_at;
\echo '=== UPWORK PROFILE MATCH SAMPLE ==='
select json_build_object('id',j.id,'profile_match',j.profile_match) from upwork_jobs j where j.profile_match is not null limit 3;
\echo '=== PROFILES ==='
select json_build_object('id',p.id,'name',p.name,'org',p.organization_id,'role',p.role,'title',p.title) from profiles p limit 50;
