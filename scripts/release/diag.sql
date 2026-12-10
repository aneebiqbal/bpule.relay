\echo '=== COLUMNS ==='
select table_name, column_name, data_type from information_schema.columns
where table_schema='public' and table_name in ('leads','messages','outcomes','upwork_jobs','upwork_applications','action_events','conversation_states','voice_profiles','relay_ai_budget_reservation','tasks','profiles')
order by table_name, ordinal_position;

\echo '=== INBOUND FULL ==='
select json_agg(row_to_json(m) order by m.created_at) as inbound
from messages m where m.direction='inbound';

\echo '=== LEADS WITH INBOUND (identity + company + status) ==='
select json_agg(json_build_object(
  'id', l.id, 'company', l.company, 'contact_name', l.contact_name,
  'contact_title', l.contact_title, 'status', l.status,
  'owner', l.owner_rep_id, 'score', l.score, 'verdict', l.verdict,
  'signal_evidence', left(l.signal_evidence,300), 'raw_input', left(l.raw_input,300),
  'created_at', l.created_at
) order by l.created_at) as leads
from leads l where exists (select 1 from messages m where m.lead_id=l.id and m.direction='inbound');

\echo '=== THREADS FOR INBOUND LEADS ==='
select json_agg(json_build_object(
  'lead_id', m.lead_id, 'dir', m.direction, 'type', m.type,
  'body', left(coalesce(nullif(m.sent_text,''), m.draft_text, m.original_draft), 500),
  'at', m.created_at, 'rep', m.rep_id, 'sent_at', m.sent_at
) order by m.created_at) as threads
from messages m where m.lead_id in (select distinct lead_id from messages where direction='inbound');

\echo '=== OUTCOMES ALL ==='
select json_agg(row_to_json(o) order by o.occurred_at) as outcomes from outcomes o;

\echo '=== OUTCOME DUPES ==='
select lead_id, stage, occurred_at::date d, count(*) n from outcomes group by 1,2,3 having count(*)>1 order by n desc;

\echo '=== ACTION EVENTS MEETING/WON ==='
select json_agg(json_build_object('lead',lead_id,'type',action_type,'actor',actor_id,'status',execution_status,'at',created_at)) as events
from action_events where action_type in ('MEETING_BOOKED','CLIENT_WON','PROPOSAL_SENT') order by created_at;

\echo '=== UPWORK JOBS ==='
select json_agg(json_build_object(
  'id', j.id, 'title', left(j.title,120), 'budget', j.budget, 'budget_type', j.budget_type,
  'hourly_min', j.hourly_rate_min, 'hourly_max', j.hourly_rate_max,
  'skills', j.skills, 'status', j.status, 'fit', j.fit_score, 'org', j.organization_id,
  'created', j.created_at, 'desc_len', length(coalesce(j.description,''))
) order by j.created_at) as jobs from upwork_jobs j;

\echo '=== UPWORK APPLICATIONS ==='
select json_agg(json_build_object(
  'id', a.id, 'job_id', a.job_id, 'profile_id', a.profile_id, 'org', a.organization_id,
  'fit_score', a.fit_score, 'fit_reason', left(coalesce(a.fit_reason,''),200),
  'risks', a.risks, 'status', a.status, 'created', a.created_at,
  'cover_len', length(a.cover_letter)
) order by a.created_at) as apps from upwork_applications a;

\echo '=== UPWORK EXTRACTION FAILURES ==='
select json_agg(json_build_object('feature',feature,'status',status,'error',left(coalesce(error,''),400),'at',created_at,'org',organization_id)) as failures
from relay_ai_budget_reservation where feature='upwork_extraction' and status='failed';

\echo '=== BUDGET RESERVATIONS SUMMARY ==='
select feature, status, count(*) n, max(created_at) latest from relay_ai_budget_reservation group by 1,2 order by 1,2;

\echo '=== VOICE PROFILE GREETINGS ==='
select json_agg(json_build_object('rep',vp.rep_id,'greeting',vp.style_card->>'greeting','calibrated',vp.calibrated_at)) as vp from voice_profiles vp;

\echo '=== IDENTITY SUSPICIOUS CONTACT NAMES ==='
select json_agg(json_build_object('id',l.id,'company',l.company,'contact_name',l.contact_name,'title',l.contact_title,'status',l.status) order by l.created_at) as suspicious
from leads l where l.contact_name is not null and (
  l.contact_name ~ '@' or length(l.contact_name)>60 or l.contact_name ~ '^[A-Z ]+$'
  or l.contact_name = l.company or l.contact_name ~ '\.(com|ai|io|dev|co)$'
  or l.contact_name ~ '^(Hi|Hey|Hello)\b' or l.contact_name ~ '^[a-z0-9_]+$'
);

\echo '=== CONVERSATION STATES ==='
select json_agg(json_build_object('lead',cs.lead_id,'stage',cs.stage,'updated',cs.updated_at)) as cs
from conversation_states cs where cs.lead_id in (select distinct lead_id from messages where direction='inbound');

\echo '=== TASKS ==='
select json_agg(json_build_object('id',t.id,'kind',t.kind,'entity',t.entity_id,'priority',t.priority_score,'why',left(coalesce(t.why_it_matters,''),160),'created',t.created_at)) as tasks
from tasks t order by t.created_at desc limit 80;
