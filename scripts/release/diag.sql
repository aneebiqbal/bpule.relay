\echo '=== MESSAGE STATE ==='
select direction, type, count(*) n,
       count(*) filter (where sent_at is null) unsent,
       count(*) filter (where draft_text is not null and draft_text <> '') has_draft_text,
       count(distinct send_disposition) disp_kinds
from messages group by 1,2 order by 1,2;

\echo '=== SEND DISPOSITION ==='
select coalesce(send_disposition,'(null)') d, count(*) n from messages group by 1 order by 2 desc;

\echo '=== REPS ==='
select r.id, r.name, count(m.id) msgs from reps r left join messages m on m.rep_id=r.id group by 1,2 order by 3 desc;

\echo '=== PROFILES ==='
select p.id, p.full_name, p.display_name, p.platform, count(m.id) msgs
from profiles p left join messages m on m.sender_profile_id=p.id group by 1,2,3,4 order by 5 desc;

\echo '=== GREETING CLASSIFICATION (outbound) ==='
with g as (
  select m.id, m.type, m.sent_at,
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
    lower(split_part(regexp_replace(coalesce(lead_name, identity_name),'^[Dd]r\.?\s+',''), ' ', 1)) recip_first,
    lower(split_part(regexp_replace(coalesce(rep_name, profile_name, profile_display),'^[Dd]r\.?\s+',''), ' ', 1)) sender_first
  from g
)
select
  count(*) n,
  count(*) filter (where token is not null and token <> '') with_greeting_name,
  count(*) filter (where token = recip_first and recip_first <> '') matches_recipient,
  count(*) filter (where token = sender_first and sender_first <> '') matches_sender,
  count(*) filter (where token is not null and token <> '' and token <> recip_first and token <> sender_first) other_name,
  count(*) filter (where token is null or token = '') no_name
from x;

\echo '=== CLASSIFICATION BY SENT STATE ==='
with g as (
  select m.id, m.sent_at,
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
    lower(split_part(regexp_replace(coalesce(lead_name, identity_name),'^[Dd]r\.?\s+',''), ' ', 1)) recip_first,
    lower(split_part(regexp_replace(coalesce(rep_name, profile_name, profile_display),'^[Dd]r\.?\s+',''), ' ', 1)) sender_first
  from g
), c as (
  select (sent_at is null) unsent,
    case when token is null or token='' then 'no_name'
         when token = recip_first then 'recipient'
         when token = sender_first then 'sender'
         else 'other' end cls
  from x
)
select unsent, cls, count(*) n from c group by 1,2 order by 1,2;
