\echo '=== ORGS ==='
select id, name, plan, created_at::date d from organizations order by created_at;
\echo '=== BUDGET FAILURES ==='
select feature, status, count(*) n, left(max(error),160) err from relay_ai_budget_reservation where status='failed' group by 1,2,4 order by 3 desc limit 20;
\echo '=== BUDGET RES ORG ==='
select organization_id, count(*) n from relay_ai_budget_reservation group by 1;
\echo '=== POST DEPLOY SENDS ==='
with g as (
  select m.id, m.type, r.name rep, l.contact_name, coalesce(nullif(m.sent_text,''),m.draft_text) body, m.sent_at, m.created_at
  from messages m left join reps r on r.id=m.rep_id left join leads l on l.id=m.lead_id
  where m.direction='outbound' and m.sent_at > '2026-12-10 12:39:00+00'
), x as (
  select *, lower(substring(body from '(?i)^\s*(?:hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day))\s+([A-Za-z''-]+)')) token,
    lower(split_part(regexp_replace(coalesce(nullif(contact_name,''),''),'^[Dd]r\.?\s+',''),' ',1)) recip_first
  from g)
select json_build_object('n',count(*),'by_type',(select json_object_agg(type,n) from (select type,count(*) n from x group by type) s),'bad',count(*) filter (where token<>recip_first and token<>''),'samples',(select json_agg(json_build_object('rep',rep,'contact',contact_name,'token',token,'recip',recip_first,'type',type,'sent',sent_at) order by sent_at) from (select * from x limit 12) y))::text as post_deploy from x;
\echo '=== WRONG GREETING BY DATE/REP ==='
with g as (
  select m.id, r.name rep_name, l.contact_name, coalesce(nullif(m.sent_text,''),m.draft_text) body, m.sent_at, m.type
  from messages m left join reps r on r.id=m.rep_id left join leads l on l.id=m.lead_id
  where m.direction='outbound' and coalesce(nullif(m.sent_text,''),m.draft_text) <> ''
), x as (
  select *, lower(substring(body from '(?i)^\s*(?:hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day))\s+([A-Za-z''-]+)')) token,
    lower(split_part(regexp_replace(coalesce(nullif(contact_name,''),''),'^[Dd]r\.?\s+',''),' ',1)) recip_first,
    lower(split_part(regexp_replace(nullif(rep_name,''),'^[Dd]r\.?\s+',''),' ',1)) sender_first
  from g)
select coalesce(sent_at::date::text,'(null)') d, rep_name, type, count(*) n from x
where token <> '' and token = sender_first and token <> recip_first
group by 1,2,3 order by 1,2,3;
\echo '=== CONTACT NAME QUALITY ==='
with l as (select id, contact_name, company from leads where contact_name is not null and contact_name <> '')
select json_build_object('named',count(*),'looks_email',count(*) filter (where contact_name ~* '@'),'looks_handle',count(*) filter (where contact_name ~* '(@|t\.me/|telegram|whatsapp|http)'),'looks_company',count(*) filter (where contact_name ~* '(llc|inc|ltd|gmbh|agency|recruit|studio|labs|ai|technolog|solut|group|consult)'),'very_long',count(*) filter (where length(contact_name)>40),'short_ok',count(*) filter (where length(contact_name)<=40 and contact_name !~* '(@|http|t\.me/)'))::text as contact_quality from l;
\echo '=== CONTACT NAME SAMPLES BAD ==='
select left(contact_name,50) name, left(company,30) company from leads where contact_name ~* '(@|http|t\.me/|telegram|whatsapp)' or length(contact_name)>40 limit 20;
\echo '=== NAMED TIMELINES ==='
select json_agg(json_build_object('lead',l.contact_name,'company',l.company,'dir',m.direction,'type',m.type,'rep',r.name,'body',left(coalesce(nullif(m.sent_text,''),m.draft_text,m.original_draft),220),'sent',m.sent_at,'created',m.created_at) order by m.created_at) as timeline
from messages m join leads l on l.id=m.lead_id left join reps r on r.id=m.rep_id
where l.contact_name ~* '(okba|vlad|ahmed|boyko|erika)';
