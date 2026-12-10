\echo '=== 12-10 sender-only leads: preview + composer draft ==='
with g as (
  select m.id msg_id, m.lead_id, m.created_at,
    coalesce(nullif(m.draft_text,''), m.sent_text) body,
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
), bad as (
  select * from x where token <> '' and token = sender_first and token <> recip_first
)
select b.type, to_char(b.created_at,'HH24:MI') t, b.recip_first,
  left(p.preview, 90) preview,
  left(cs.composer_draft->>'text', 90) composer_text,
  left(cs.composer_draft->>'originalText', 90) composer_orig,
  left(cs.composer_draft->>'intent', 12) intent
from bad b
left join lead_message_previews p on p.lead_id = b.lead_id
left join conversation_states cs on cs.lead_id = b.lead_id
order by b.created_at limit 20;

\echo '=== conversation_states columns ==='
select column_name||':'||data_type from information_schema.columns
where table_schema='public' and table_name='conversation_states' order by ordinal_position;

\echo '=== preview classification (all) ==='
with g as (
  select p.lead_id, p.preview,
    r.name rep_name, l.contact_name lead_name, ri.identity_name identity_name
  from lead_message_previews p
  left join leads l on l.id = p.lead_id
  left join reps r on r.id = l.owner_rep_id
  left join revenue_identities ri on ri.id = l.revenue_identity_id
  where p.direction = 'outbound'
), x as (
  select *,
    lower(substring(preview from '(?i)^\s*(?:hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day))\s+([A-Za-z''-]+)')) token,
    lower(split_part(regexp_replace(coalesce(nullif(lead_name,''), identity_name),'^[Dd]r\.?\s+',''), ' ', 1)) recip_first,
    lower(split_part(regexp_replace(nullif(rep_name,''),'^[Dd]r\.?\s+',''), ' ', 1)) sender_first
  from g
)
select count(*) n,
  count(*) filter (where token <> '' and token = recip_first) recipient_ok,
  count(*) filter (where token <> '' and token = sender_first and token <> recip_first) sender_only,
  count(*) filter (where token <> '' and token <> recip_first and token <> sender_first) other,
  count(*) filter (where token is null or token = '') no_name
from x;
