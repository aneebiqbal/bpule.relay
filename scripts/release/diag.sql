\echo '=== INBOUND COMPACT ==='
select json_agg(json_build_object('lead',l.contact_name,'body',left(coalesce(m.sent_text,m.draft_text,m.original_draft),90),'at',m.created_at,'after_out',(select count(*) from messages m2 where m2.lead_id=m.lead_id and m2.direction='outbound' and m2.created_at>m.created_at)) order by m.created_at) as inbound
from messages m join leads l on l.id=m.lead_id where m.direction='inbound';
\echo '=== POSITIVE COMMERCIAL THREAD ==='
select json_agg(json_build_object('lead',l.contact_name,'dir',m.direction,'type',m.type,'rep',r.name,'body',left(coalesce(nullif(m.sent_text,''),m.draft_text),200),'at',m.created_at) order by m.created_at) as thread
from messages m join leads l on l.id=m.lead_id left join reps r on r.id=m.rep_id where l.id='f8e32136-f5e4-4764-8582-8d0dbe6a7beb';
\echo '=== UPWORK EXTRACT FAIL SAMPLE ==='
select left(error,600) err from relay_ai_budget_reservation where feature='upwork_extraction' and status='failed' limit 2;
