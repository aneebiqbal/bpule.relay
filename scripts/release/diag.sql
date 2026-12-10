\echo '=== DAILY SENT_TEXT CLASSIFICATION ==='
with g as (
  select m.id, m.type, m.created_at,
    coalesce(nullif(m.draft_text,''), m.sent_text) body,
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
select created_at::date d,
  count(*) n,
  count(*) filter (where token <> '' and token = recip_first) recipient_ok,
  count(*) filter (where token <> '' and token = sender_first and token <> recip_first) sender_only,
  count(*) filter (where token <> '' and token <> recip_first and token <> sender_first) other,
  count(*) filter (where token is null or token = '') no_name
from x group by 1 order by 1;

\echo '=== POST-FIX WINDOW (>= 2026-12-09) ==='
with g as (
  select m.id, m.type, m.created_at,
    coalesce(nullif(m.draft_text,''), m.sent_text) body,
    r.name rep_name, l.contact_name lead_name, ri.identity_name identity_name
  from messages m
  left join reps r on r.id = m.rep_id
  left join leads l on l.id = m.lead_id
  left join revenue_identities ri on ri.id = m.revenue_identity_id
  where m.direction = 'outbound' and m.created_at >= '2026-12-09'
), x as (
  select *,
    lower(substring(body from '(?i)^\s*(?:hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day))\s+([A-Za-z''-]+)')) token,
    lower(split_part(regexp_replace(coalesce(nullif(lead_name,''), identity_name),'^[Dd]r\.?\s+',''), ' ', 1)) recip_first,
    lower(split_part(regexp_replace(nullif(rep_name,''),'^[Dd]r\.?\s+',''), ' ', 1)) sender_first
  from g
)
select type, count(*) n,
  count(*) filter (where token <> '' and token = recip_first) recipient_ok,
  count(*) filter (where token <> '' and token = sender_first and token <> recip_first) sender_only,
  count(*) filter (where token <> '' and token <> recip_first and token <> sender_first) other,
  count(*) filter (where token is null or token = '') no_name
from x group by 1 order by 1;

\echo '=== MESSAGES CREATED LAST 24H ==='
select id, type, created_at, left(coalesce(nullif(draft_text,''),sent_text),100) snippet
from messages order by created_at desc limit 10;
