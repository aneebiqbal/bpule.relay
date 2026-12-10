\echo '=== TEST LEADS ==='
select id, organization_id, contact_name, company, is_test, source_kind, created_at::date d
from leads
where is_test = true or source_kind = 'TEST'
order by created_at desc limit 10;
\echo '=== LEADS WITH CONTACT NAME (recent) ==='
select id, organization_id, contact_name, company, is_test, source_kind, created_at::date d
from leads
where contact_name is not null and contact_name <> ''
order by created_at desc limit 10;
