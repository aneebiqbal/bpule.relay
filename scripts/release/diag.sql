\echo '=== BUDGET FAILURES ==='
select feature, status, count(*) n, left(min(error),200) err from relay_ai_budget_reservation where status='failed' group by 1,2 order by 3 desc limit 20;
\echo '=== INBOUND NO REPLY ==='
select l.contact_name, m.type, left(coalesce(m.sent_text,m.draft_text,m.original_draft),70) body, m.created_at::timestamp(0) at,
  (select count(*) from messages m2 where m2.lead_id=m.lead_id and m2.direction='outbound' and m2.created_at > m.created_at) after_out
from messages m join leads l on l.id=m.lead_id
where m.direction='inbound' order by m.created_at;
\echo '=== SENDER ATTRIBUTION ==='
select r.name rep, count(*) n, count(*) filter (where m.sender_attribution_status is null) null_attr, count(*) filter (where m.sender_profile_id is null) null_profile from messages m left join reps r on r.id=m.rep_id where m.direction='outbound' group by 1 order by 2 desc;
\echo '=== LEADS REPLIED DETAIL ==='
select l.id, l.contact_name, l.company, l.status, l.connection_accepted_at::date acc, l.canonical_score, l.verdict from leads l where l.status='replied' order by l.contact_name limit 25;
