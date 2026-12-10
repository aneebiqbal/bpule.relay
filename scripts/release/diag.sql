\echo '=== STYLE CARD GREETINGS (voice_profiles) ==='
select p.id, r.name rep_name, p.platform,
       coalesce(p.style_card->>'greeting','(none)') greeting,
       length(p.style_card->>'greeting') glen
from voice_profiles p left join reps r on r.id = p.rep_id
order by glen desc;

\echo '=== STYLE CARD GREETING SHAPES ==='
select case
         when p.style_card->>'greeting' is null then 'none'
         when p.style_card->>'greeting' ~ '^[A-Za-z]+$' then 'bare_word'
         else 'contains_space_or_name'
       end shape,
       count(*) n
from voice_profiles p group by 1 order by 2 desc;

\echo '=== COMMUNICATION PREFERENCES ==='
select category, status, count(*) n,
       count(*) filter (where preference ~ '[A-Z][a-z]{2,}') with_capital_word
from communication_preferences group by 1,2 order by 1,2;

\echo '=== COMMUNICATION PREFERENCES SAMPLE (categories) ==='
select category, left(preference, 120) pref, status
from communication_preferences
where preference ~ '[A-Z][a-z]{2,}'
order by category limit 40;

\echo '=== PROFILE COMMUNICATION STYLE KEYS ==='
select id, platform,
       communication_style->>'greeting' cs_greeting,
       left(communication_style::text, 120) cs_raw
from profiles
where communication_style is not null
  and (communication_style->>'greeting' is not null
       or communication_style::text ~ 'Hi |Hey |Hello ')
limit 20;

\echo '=== MESSAGES: draft vs sent vs original ==='
select count(*) n,
  count(draft_text) has_draft_text,
  count(sent_text) has_sent_text,
  count(original_draft) has_original,
  count(*) filter (where draft_text is not null and sent_text is not null and draft_text = sent_text) draft_eq_sent,
  count(*) filter (where original_draft is not null and sent_text is not null and original_draft = sent_text) orig_eq_sent
from messages;

\echo '=== ORIGINAL_DRAFT GREETING CLASSIFICATION ==='
with g as (
  select m.id,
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
select
  count(*) n,
  count(*) filter (where token <> '' and token = recip_first) recipient_ok,
  count(*) filter (where token <> '' and token = sender_first and token <> recip_first) sender_only,
  count(*) filter (where token <> '' and token <> recip_first and token <> sender_first) other,
  count(*) filter (where token is null or token = '') no_name
from x;

\echo '=== SENDER ATTRIBUTION / THREAD STATUS ==='
select coalesce(sender_attribution_status,'(null)') attr, coalesce(thread_status,'(null)') thr, count(*) n
from messages group by 1,2 order by 3 desc;
