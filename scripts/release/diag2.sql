\echo '=== TASK TABLES ==='
select table_name from information_schema.tables where table_schema='public' and table_name like '%task%';

\echo '=== ACTION EVENT TYPES ==='
select action_type, execution_status, count(*) n, max(occurred_at) latest from action_events group by 1,2 order by 1,2;

\echo '=== ACTION EVENTS MEETING/WON ==='
select json_agg(json_build_object('lead',lead_id,'type',action_type,'actor',actor_id,'status',execution_status,'at',occurred_at,'key',idempotency_key)) as events
from action_events where action_type in ('MEETING_BOOKED','CLIENT_WON','PROPOSAL_SENT');

\echo '=== UPWORK JOBS ==='
select json_agg(json_build_object(
  'id', j.id, 'title', left(j.title,140), 'budget', j.budget, 'budget_type', j.budget_type,
  'budget_min', j.budget_min, 'budget_max', j.budget_max,
  'hourly_min', j.hourly_rate_min, 'hourly_max', j.hourly_rate_max,
  'required_skills', j.required_skills, 'skills', j.skills, 'status', j.status,
  'score', j.score, 'canonical_score', j.canonical_score, 'verdict', j.verdict,
  'profile_match', j.profile_match, 'score_breakdown', j.score_breakdown, 'scored_at', j.scored_at,
  'org', j.organization_id, 'created', j.created_at, 'desc_len', length(coalesce(j.description,'')),
  'extracted', j.extracted_fields
) order by j.created_at) as jobs from upwork_jobs j;

\echo '=== UPWORK APPLICATIONS ==='
select json_agg(json_build_object(
  'id', a.id, 'job_id', a.job_id, 'person_profile_id', a.person_profile_id, 'org', a.organization_id,
  'fit_score', a.fit_score, 'fit_reason', left(coalesce(a.fit_reason,''),300),
  'risks', a.risks, 'status', a.status, 'created', a.created_at,
  'proposal_len', length(coalesce(a.proposal_text,'')), 'submitted_at', a.submitted_at,
  'first_reply_at', a.first_reply_at, 'latest_reply_at', a.latest_reply_at,
  'interview_at', a.interview_at, 'won_at', a.won_at, 'connects_spent', a.connects_spent
) order by a.created_at) as apps from upwork_applications a;

\echo '=== UPWORK EXTRACTION FAILURES FULL ==='
select json_agg(json_build_object('error',error,'at',created_at,'org',organization_id,'model',model_used,'feature',feature)) as failures
from relay_ai_budget_reservation where feature='upwork_extraction' and status='failed';

\echo '=== ALL LEADS IDENTITY ==='
select json_agg(json_build_object('id',l.id,'company',l.company,'contact_name',l.contact_name,'title',l.contact_title,'status',l.status,'created',l.created_at) order by l.created_at) as leads
from leads l;

\echo '=== UPWORK JOB FACTS SAMPLE ==='
select json_agg(json_build_object('id',j.id,'job_facts',j.job_facts,'profile_match',j.profile_match)) as facts
from upwork_jobs j where j.job_facts is not null limit 5;

\echo '=== PROFILES ==='
select json_agg(json_build_object('id',p.id,'name',p.name,'org',p.organization_id,'role',p.role,'title',p.title)) as profiles from profiles p limit 50;
