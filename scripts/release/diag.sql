\echo '=== ALL DRAFT-LIKE TABLES ==='
select table_name from information_schema.tables
where table_schema='public' and (table_name like '%draft%' or table_name like '%message%' or table_name like '%communication%')
order by 1;

\echo '=== ROW COUNTS ==='
select 'messages' t, count(*) n from messages
union all select 'relay_growth_drafts', count(*) from relay_growth_drafts
union all select 'content_drafts', count(*) from content_drafts
union all select 'prepared_email_drafts', count(*) from prepared_email_drafts;

\echo '=== VOICE PROFILE GREETINGS ==='
select p.id, r.name rep_name,
       coalesce(p.style_card->>'greeting','(none)') greeting,
       coalesce(p.style_card->>'openers','(none)') openers,
       p.sample_source
from voice_profiles p left join reps r on r.id = p.rep_id;

\echo '=== VOICE PROFILE STYLE KEYS ==='
select p.id, jsonb_object_keys(p.style_card) k
from voice_profiles p order by 1,2;

\echo '=== PROFILES communication_style ==='
select id, platform, left(communication_style::text, 200) cs
from profiles where communication_style is not null;

\echo '=== ORIGINAL_DRAFT SENDER-ONLY BY TYPE ==='
with g as (
  select m.id, m.type, m.created_at,
    coalesce(nullif(m.original_draft,''), nullif(m.draft_text,''), m.sent_text) body,
    r.name rep_name, l.contact_name lead_name, ri.identity_name identity_name
  from messages m
  left join reps r on r.id = m.rep_id
  left join leads l on l.id = m.lead_id
  left join revenue_identities ri on ri.id = m.revenue_identity_id
  where m.direction = 'outbound'
), x as (
  select *,
    lower(substring(body from '(?i)^\s*(?:hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day))\s+([A-Za-z''-]+)')) token,
    lower(split_part(regexp_replace(coalesce(nullif(lead_name,''), identity_name),'^[Dd]r\.?\s+',''), ' ', 1)) recip_first,
    lower(split_part(regexp_replace(nullif(rep_name,''),'^[Dd]r\.?\s+',''), ' ', 1)) sender_first
  from g
)
select type,
  count(*) n,
  count(*) filter (where token <> '' and token = recip_first) recipient_ok,
  count(*) filter (where token <> '' and token = sender_first and token <> recip_first) sender_only,
  count(*) filter (where token <> '' and token <> recip_first and token <> sender_first) other
from x group by 1 order by 1;

\echo '=== ORIGINAL_DRAFT SENDER-ONLY BY WEEK ==='
with g as (
  select m.id, m.created_at,
    coalesce(nullif(m.original_draft,''), nullif(m.draft_text,''), m.sent_text) body,
    r.name rep_name, l.contact_name lead_name, ri.identity_name identity_name
  from messages m
  left join reps r on r.id = m.rep_id
  left join leads l on l.id = m.lead_id
  left join revenue_identities ri on ri.id = m.revenue_identity_id
  where m.direction = 'outbound'
), x as (
  select *,
    lower(substring(body from '(?i)^\s*(?:hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day))\s+([A-Za-z''-]+)')) token,
    lower(split_part(regexp_replace(coalesce(nullif(lead_name,''), identity_name),'^[Dd]r\.?\s+',''), ' ', 1)) recip_first,
    lower(split_part(regexp_replace(nullif(rep_name,''),'^[Dd]r\.?\s+',''), ' ', 1)) sender_first
  from g
)
select date_trunc('week', created_at)::date wk,
  count(*) n,
  count(*) filter (where token <> '' and token = sender_first and token <> recip_first) sender_only
from x group by 1 order by 1;
