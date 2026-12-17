-- Real-PostgreSQL regression evidence for the atomic transfer procedure.
-- Runs inside one transaction and ROLLBACKs so the database is left unchanged.
-- Applied against relay_rel_final (latest main + data-integrity patch).

begin;

insert into assigned_tasks (id, organization_id, assignee_rep_id, created_by_rep_id, kind, title, status)
values
 ('eeeeeeee-0000-4000-8000-0000000000a1','11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000003','aaaaaaaa-0000-0000-0000-000000000002','REVIEW','Atomic Review','OPEN'),
 ('eeeeeeee-0000-4000-8000-0000000000a2','11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000003','aaaaaaaa-0000-0000-0000-000000000002','CUSTOM','Move me','OPEN'),
 ('eeeeeeee-0000-4000-8000-0000000000a3','11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000004','aaaaaaaa-0000-0000-0000-000000000002','REVIEW','Atomic Review','OPEN')
on conflict (id) do nothing;

\echo '--- preview: conflict surfaced before confirmation ---'
select public.transfer_assigned_tasks('11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000003','aaaaaaaa-0000-0000-0000-000000000004','aaaaaaaa-0000-0000-0000-000000000002',null,null,null,true,'ABORT') as preview;

\echo '--- apply ABORT: all originals unchanged ---'
select public.transfer_assigned_tasks('11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000003','aaaaaaaa-0000-0000-0000-000000000004','aaaaaaaa-0000-0000-0000-000000000002',null,null,null,false,'ABORT') as abort_result;
select id::text, assignee_rep_id::text from assigned_tasks where id::text like 'eeeeeeee-0000-4000-8000-0000000000a%' order by id;
select count(*) as events_after_abort from task_events where task_id::text like 'eeeeeeee-0000-4000-8000-0000000000a%';

\echo '--- apply SKIP: conflicting review stays, non-conflicting work moves ---'
select public.transfer_assigned_tasks('11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000003','aaaaaaaa-0000-0000-0000-000000000004','aaaaaaaa-0000-0000-0000-000000000002',null,null,null,false,'SKIP') as skip_result;
select id::text, assignee_rep_id::text, previous_assignee_rep_id::text from assigned_tasks where id::text like 'eeeeeeee-0000-4000-8000-0000000000a%' order by id;
select task_id::text, event_type from task_events where task_id::text like 'eeeeeeee-0000-4000-8000-0000000000a%' order by task_id;

\echo '--- retry: idempotent ---'
select public.transfer_assigned_tasks('11111111-1111-1111-1111-111111111111','aaaaaaaa-0000-0000-0000-000000000003','aaaaaaaa-0000-0000-0000-000000000004','aaaaaaaa-0000-0000-0000-000000000002',null,null,null,false,'SKIP') as retry_result;

rollback;
