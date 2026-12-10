\echo '=== lead_message_previews schema ==='
select column_name||':'||data_type from information_schema.columns
where table_schema='public' and table_name='lead_message_previews' order by ordinal_position;

\echo '=== lead_message_previews count ==='
select count(*) n from lead_message_previews;

\echo '=== lead_message_previews sample ==='
select * from lead_message_previews order by 1 desc limit 3;

\echo '=== messages model_used distribution ==='
select coalesce(model_used,'(null)') m, count(*) n from messages group by 1 order by 2 desc;

\echo '=== 12-10 sender-only detail ==='
with g as (
  select m.id, m.type, m.created_at, m.model_used, m.rep_id, m.sender_profile_id,
    coalesce(nullif(m.draft_text,''), m.sent_text) body,
    m.original_draft,
    r.name rep_name, l.contact_name lead_name, ri.identity_name identity_name
  from messages m
  left join reps r on r.id = m.rep_id
  left join leads l on l.id = m.lead_id
  left join revenue_identities ri on ri.id = m.revenue_identity_id
  where m.direction = 'outbound' and m.created_at >= '2026-12-10'
), x as (
  select *,
    lower(substring(body from '(?i)^\s*(?:hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day))\s+([A-Za-z''-]+)')) token,
    lower(split_part(regexp_replace(coalesce(nullif(lead_name,''), identity_name),'^[Dd]r\.?\s+',''), ' ', 1)) recip_first,
    lower(split_part(regexp_replace(nullif(rep_name,''),'^[Dd]r\.?\s+',''), ' ', 1)) sender_first
  from g
)
select id, type, to_char(created_at,'HH24:MI') t, model_used, rep_name, recip_first, sender_first,
  left(body,80) snippet
from x
where token <> '' and token = sender_first and token <> recip_first
order by created_at limit 25;
