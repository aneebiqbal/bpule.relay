\echo '=== MSG OVERVIEW ==='
select json_build_object(
 'total', count(*),
 'outbound', count(*) filter (where direction='outbound'),
 'inbound', count(*) filter (where direction='inbound'),
 'out_sent', count(*) filter (where direction='outbound' and coalesce(sent_text,'')<>''),
 'out_draft_only', count(*) filter (where direction='outbound' and coalesce(sent_text,'')='' and coalesce(draft_text,'')<>''),
 'out_empty', count(*) filter (where direction='outbound' and coalesce(sent_text,'')='' and coalesce(draft_text,'')=''),
 'post_deploy_sent', count(*) filter (where direction='outbound' and sent_at > '2026-12-10 12:39:00+00'),
 'post_deploy_any', count(*) filter (where created_at > '2026-12-10 12:39:00+00'),
 'sent_after_1211', count(*) filter (where direction='outbound' and sent_at > '2026-12-11 00:00:00+00')
)::text as msg_overview from messages;
\echo '=== GREETING CLASSIFICATION ==='
with g as (
  select m.id, coalesce(nullif(m.sent_text,''), m.draft_text) body,
    r.name rep_name, l.contact_name, ri.identity_name, m.type, m.sent_at, m.created_at
  from messages m
  left join reps r on r.id=m.rep_id
  left join leads l on l.id=m.lead_id
  left join revenue_identities ri on ri.id=m.revenue_identity_id
  where m.direction='outbound' and coalesce(nullif(m.sent_text,''), m.draft_text) <> ''
), x as (
  select *,
    lower(substring(body from '(?i)^\s*(?:hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day))\s+([A-Za-z''-]+)')) token,
    lower(split_part(regexp_replace(coalesce(nullif(contact_name,''), identity_name),'^[Dd]r\.?\s+',''),' ',1)) recip_first,
    lower(split_part(regexp_replace(nullif(rep_name,''),'^[Dd]r\.?\s+',''),' ',1)) sender_first
  from g
)
select json_build_object(
 'with_body', count(*),
 'token_present', count(*) filter (where token <> ''),
 'token_eq_recip', count(*) filter (where token <> '' and token = recip_first),
 'token_eq_sender', count(*) filter (where token <> '' and token = sender_first and token <> recip_first),
 'token_other', count(*) filter (where token <> '' and token <> recip_first and token <> sender_first),
 'no_greeting', count(*) filter (where token = ''),
 'post_deploy_token_eq_sender', count(*) filter (where token <> '' and token = sender_first and token <> recip_first and sent_at > '2026-12-10 12:39:00+00')
)::text as greeting_class from x;
\echo '=== OTHER-NAME GREETINGS ==='
with g as (
  select m.id, coalesce(nullif(m.sent_text,''), m.draft_text) body,
    r.name rep_name, l.contact_name, ri.identity_name, m.type, m.sent_at
  from messages m left join reps r on r.id=m.rep_id left join leads l on l.id=m.lead_id
  left join revenue_identities ri on ri.id=m.revenue_identity_id
  where m.direction='outbound' and coalesce(nullif(m.sent_text,''), m.draft_text) <> ''
), x as (
  select *, lower(substring(body from '(?i)^\s*(?:hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day))\s+([A-Za-z''-]+)')) token,
    lower(split_part(regexp_replace(coalesce(nullif(contact_name,''), identity_name),'^[Dd]r\.?\s+',''),' ',1)) recip_first,
    lower(split_part(regexp_replace(nullif(rep_name,''),'^[Dd]r\.?\s+',''),' ',1)) sender_first
  from g)
select left(body,70) body, rep_name, contact_name, identity_name, type, token, sent_at::date d from x
where token <> '' and token <> recip_first and token <> sender_first limit 25;
\echo '=== NAMED LEADS ==='
select id, contact_name, company, contact_title, status, verdict, canonical_score, source_kind, created_at::date d, connection_accepted_at::date acc from leads
where contact_name ~* '(okba|vlad|ahmed|boyko|erika)' order by created_at;
\echo '=== NAMED IDENTITIES ==='
select id, identity_name, title, slug from revenue_identities where identity_name ~* '(okba|vlad|ahmed|boyko|erika)';
\echo '=== NAMED IN MESSAGES ==='
select distinct lead_id, left(coalesce(nullif(sent_text,''),draft_text),70) body from messages where coalesce(sent_text,draft_text) ~* '(okba|vlad|ahmed|boyko|erika)' limit 25;
\echo '=== CONV STATES ==='
select stage, count(*) n, count(*) filter (where composer_draft is not null) drafts, count(*) filter (where last_reply_at is not null) replied, count(*) filter (where won_at is not null) won, count(*) filter (where lost_at is not null) lost, count(*) filter (where followup_count>0) followed from conversation_states group by 1 order by 2 desc;
\echo '=== CONV DRAFTS ==='
select cs.lead_id, l.contact_name, left(cs.composer_draft->>'text',90) txt, cs.updated_at::date d from conversation_states cs left join leads l on l.id=cs.lead_id where cs.composer_draft is not null order by cs.updated_at desc limit 30;
\echo '=== OUTCOMES ==='
select stage, count(*) n, min(occurred_at)::date mn, max(occurred_at)::date mx from outcomes group by 1 order by 2 desc;
\echo '=== OUTCOME ROWS ==='
select lead_id, stage, occurred_at::date d from outcomes order by occurred_at desc limit 40;
\echo '=== BUDGET RES ==='
select usage_date, feature, status, is_gpt, count(*) n, round(sum(estimated_micro_usd)/1000000.0,4) est_usd, round(sum(actual_micro_usd)/1000000.0,4) act_usd, count(*) filter (where expires_at < now() and status='HELD') expired_held from relay_ai_budget_reservation group by 1,2,3,4 order by 1 desc,2,3 limit 90;
\echo '=== BUDGET DAY ==='
select organization_id, usage_date, spent_micro_usd, gpt_spent_micro_usd, calls from relay_ai_budget_day order by usage_date desc limit 20;
\echo '=== UPWORK JOBS ==='
select json_build_object('n',count(*),'by_verdict',(select json_object_agg(verdict,n) from (select verdict,count(*) n from upwork_jobs group by verdict) s),'by_status',(select json_object_agg(status,n) from (select status,count(*) n from upwork_jobs group by status) s),'scored',count(*) filter (where canonical_score is not null),'archived',count(*) filter (where archived_at is not null))::text as upwork_jobs from upwork_jobs;
\echo '=== UPWORK APPS ==='
select status, count(*) n, count(*) filter (where submitted_at is not null) submitted, count(*) filter (where first_reply_at is not null) replied, count(*) filter (where interview_at is not null) interview, count(*) filter (where won_at is not null) won, count(*) filter (where lost_at is not null) lost from upwork_applications group by 1 order by 2 desc;
\echo '=== UPWORK APP ROWS ==='
select id, job_id, fit_score, status, submitted_at::date sub, first_reply_at::date rep, interview_at::date iv, won_at::date won, lost_at::date lost, connects_spent from upwork_applications order by created_at desc limit 20;
\echo '=== LEADS ==='
select json_build_object('n',count(*),'by_status',(select json_object_agg(status,n) from (select status,count(*) n from leads group by status) s),'by_verdict',(select json_object_agg(verdict,n) from (select verdict,count(*) n from leads group by verdict) s),'by_source_kind',(select json_object_agg(source_kind,n) from (select source_kind,count(*) n from leads group by source_kind) s),'accepted',count(*) filter (where connection_accepted_at is not null),'archived',count(*) filter (where archived),'test',count(*) filter (where is_test))::text as leads from leads;
\echo '=== LEADS BY SOURCE ==='
select source, source_kind, count(*) n from leads group by 1,2 order by 3 desc limit 30;
\echo '=== EDIT LEARNING ==='
select send_disposition, count(*) n, round(avg(edit_distance),1) avg_dist, count(*) filter (where greeting_changed) greet, count(*) filter (where made_shorter) shorter, count(*) filter (where made_longer) longer from edit_learning group by 1 order by 2 desc;
\echo '=== ACTION EVENTS ==='
select action_type, execution_status, count(*) n from action_events group by 1,2 order by 3 desc limit 40;
