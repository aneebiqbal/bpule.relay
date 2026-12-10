\echo '=== REFINED CLASSIFICATION (recipient known) ==='
with g as (
  select m.id, m.type, m.sent_at, m.created_at,
    coalesce(nullif(m.draft_text,''), m.sent_text) body,
    r.name rep_name, p.full_name profile_name, p.display_name profile_display,
    l.contact_name lead_name, ri.identity_name identity_name
  from messages m
  left join reps r on r.id = m.rep_id
  left join profiles p on p.id = m.sender_profile_id
  left join leads l on l.id = m.lead_id
  left join revenue_identities ri on ri.id = m.revenue_identity_id
  where m.direction = 'outbound'
), x as (
  select *,
    lower(substring(body from '(?i)^\s*(?:hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day))\s+([A-Za-z''-]+)')) token,
    lower(split_part(regexp_replace(coalesce(nullif(lead_name,''), identity_name),'^[Dd]r\.?\s+',''), ' ', 1)) recip_first,
    lower(split_part(regexp_replace(coalesce(nullif(rep_name,''), profile_name, profile_display),'^[Dd]r\.?\s+',''), ' ', 1)) sender_first,
    lower(split_part(regexp_replace(nullif(rep_name,''),'^[Dd]r\.?\s+',''), ' ', 1)) rep_first,
    lower(split_part(regexp_replace(coalesce(nullif(profile_name,''), profile_display),'^[Dd]r\.?\s+',''), ' ', 1)) prof_first
  from g
)
select
  count(*) n,
  count(*) filter (where recip_first <> '') recip_known,
  count(*) filter (where recip_first <> '' and token <> '') recip_known_with_token,
  count(*) filter (where recip_first <> '' and token = recip_first) ok_recipient,
  count(*) filter (where recip_first <> '' and token <> '' and token = rep_first and token <> recip_first) sender_rep_only,
  count(*) filter (where recip_first <> '' and token <> '' and token = prof_first and token <> recip_first) sender_profile_only,
  count(*) filter (where recip_first <> '' and token <> '' and token <> recip_first and token <> rep_first and token <> prof_first) other
from x;

\echo '=== BY MESSAGE TYPE (recipient known, sender-only) ==='
with g as (
  select m.id, m.type,
    coalesce(nullif(m.draft_text,''), m.sent_text) body,
    r.name rep_name, p.full_name profile_name, p.display_name profile_display,
    l.contact_name lead_name, ri.identity_name identity_name
  from messages m
  left join reps r on r.id = m.rep_id
  left join profiles p on p.id = m.sender_profile_id
  left join leads l on l.id = m.lead_id
  left join revenue_identities ri on ri.id = m.revenue_identity_id
  where m.direction = 'outbound'
), x as (
  select *,
    lower(substring(body from '(?i)^\s*(?:hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day))\s+([A-Za-z''-]+)')) token,
    lower(split_part(regexp_replace(coalesce(nullif(lead_name,''), identity_name),'^[Dd]r\.?\s+',''), ' ', 1)) recip_first,
    lower(split_part(regexp_replace(coalesce(nullif(rep_name,''), profile_name, profile_display),'^[Dd]r\.?\s+',''), ' ', 1)) sender_first
  from g
)
select type,
  count(*) filter (where recip_first <> '' and token <> '') denom,
  count(*) filter (where recip_first <> '' and token <> '' and token = sender_first and token <> recip_first) sender_only,
  count(*) filter (where recip_first <> '' and token <> '' and token = recip_first) recipient_ok
from x group by 1 order by 1;

\echo '=== BY SENDER REP (recipient known, sender-only) ==='
with g as (
  select m.id, r.name rep_name, p.full_name profile_name,
    coalesce(nullif(m.draft_text,''), m.sent_text) body,
    l.contact_name lead_name, ri.identity_name identity_name
  from messages m
  left join reps r on r.id = m.rep_id
  left join profiles p on p.id = m.sender_profile_id
  left join leads l on l.id = m.lead_id
  left join revenue_identities ri on ri.id = m.revenue_identity_id
  where m.direction = 'outbound'
), x as (
  select *,
    lower(substring(body from '(?i)^\s*(?:hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day))\s+([A-Za-z''-]+)')) token,
    lower(split_part(regexp_replace(coalesce(nullif(lead_name,''), identity_name),'^[Dd]r\.?\s+',''), ' ', 1)) recip_first,
    lower(split_part(regexp_replace(coalesce(nullif(rep_name,''), profile_name),'^[Dd]r\.?\s+',''), ' ', 1)) sender_first
  from g
)
select rep_name, profile_name,
  count(*) filter (where recip_first <> '' and token <> '') denom,
  count(*) filter (where recip_first <> '' and token <> '' and token = sender_first and token <> recip_first) sender_only
from x group by 1,2 order by 2 desc;

\echo '=== TIME BOUNDARY (sender-only by week) ==='
with g as (
  select m.id, m.created_at,
    coalesce(nullif(m.draft_text,''), m.sent_text) body,
    r.name rep_name, p.full_name profile_name,
    l.contact_name lead_name, ri.identity_name identity_name
  from messages m
  left join reps r on r.id = m.rep_id
  left join profiles p on p.id = m.sender_profile_id
  left join leads l on l.id = m.lead_id
  left join revenue_identities ri on ri.id = m.revenue_identity_id
  where m.direction = 'outbound'
), x as (
  select *,
    lower(substring(body from '(?i)^\s*(?:hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day))\s+([A-Za-z''-]+)')) token,
    lower(split_part(regexp_replace(coalesce(nullif(lead_name,''), identity_name),'^[Dd]r\.?\s+',''), ' ', 1)) recip_first,
    lower(split_part(regexp_replace(coalesce(nullif(rep_name,''), profile_name),'^[Dd]r\.?\s+',''), ' ', 1)) sender_first
  from g
)
select date_trunc('week', created_at)::date wk,
  count(*) filter (where recip_first <> '' and token <> '') denom,
  count(*) filter (where recip_first <> '' and token <> '' and token = sender_first and token <> recip_first) sender_only
from x group by 1 order by 1;

\echo '=== SAMPLES (sender-only, redacted surnames) ==='
with g as (
  select m.id, m.type, m.created_at,
    coalesce(nullif(m.draft_text,''), m.sent_text) body,
    r.name rep_name, p.full_name profile_name,
    l.contact_name lead_name, ri.identity_name identity_name
  from messages m
  left join reps r on r.id = m.rep_id
  left join profiles p on p.id = m.sender_profile_id
  left join leads l on l.id = m.lead_id
  left join revenue_identities ri on ri.id = m.revenue_identity_id
  where m.direction = 'outbound'
), x as (
  select *,
    lower(substring(body from '(?i)^\s*(?:hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day))\s+([A-Za-z''-]+)')) token,
    lower(split_part(regexp_replace(coalesce(nullif(lead_name,''), identity_name),'^[Dd]r\.?\s+',''), ' ', 1)) recip_first,
    lower(split_part(regexp_replace(coalesce(nullif(rep_name,''), profile_name),'^[Dd]r\.?\s+',''), ' ', 1)) sender_first
  from g
)
select type, to_char(created_at,'YYYY-MM-DD') d,
  token, recip_first, sender_first,
  left(body, 90) snippet
from x
where recip_first <> '' and token <> '' and token = sender_first and token <> recip_first
order by created_at desc limit 12;
