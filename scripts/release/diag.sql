\echo '=== TABLE COUNTS ==='
select 'prepared_email_drafts' t, count(*) n from prepared_email_drafts
union all select 'messages', count(*) from messages
union all select 'relay_growth_drafts', count(*) from relay_growth_drafts
union all select 'content_drafts', count(*) from content_drafts
union all select 'leads', count(*) from leads
union all select 'revenue_identities', count(*) from revenue_identities
order by 1;

\echo '=== prepared_email_drafts BY STATUS ==='
select draft_status, count(*) n, min(created_at)::date first_created, max(created_at)::date last_created
from prepared_email_drafts group by 1 order by 2 desc;

\echo '=== messages BY direction/type ==='
select direction, type, count(*) n,
       count(draft_text) has_draft, count(sent_text) has_sent
from messages group by 1,2 order by 3 desc;

\echo '=== messages sample ==='
select id, lead_id, rep_id, sender_profile_id, direction, type,
       left(coalesce(draft_text,sent_text),120) snippet,
       created_at::date d
from messages order by created_at desc limit 8;
