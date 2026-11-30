-- Team Command Center — disposable staging fixtures.
--
-- The authenticated acceptance specs (e2e/admin-team-command*.spec.ts) run
-- against these rows. Apply to the throwaway staging database only:
--
--   psql "$RELAY_STAGING_DATABASE_URL" -f scripts/qa/team-command-fixtures.sql
--
-- Org d2cc7297… ("Accept People") is created by the Studio V3 staging
-- acceptance run; this file adds the command-center fixtures to it. Nothing
-- here touches production.

-- Profile + channel identity + canonical seats for the primary rep.
insert into profiles (id, organization_id, rep_id, platform, label)
values ('aaaaaaaa-1111-4111-8111-000000000001', 'd2cc7297-e511-4de6-8f4a-9f7ed81a743f', '2b4e62fa-91f5-475a-ac48-b50ba37d5760', 'linkedin', 'QA Command Profile')
on conflict (id) do nothing;

insert into revenue_identities (id, organization_id, slug, identity_name, profile_id, channel, status, source_kind)
values ('aaaaaaaa-1111-4111-8111-000000000002', 'd2cc7297-e511-4de6-8f4a-9f7ed81a743f', 'qa-command-identity', 'QA Command Identity', 'aaaaaaaa-1111-4111-8111-000000000001', 'linkedin', 'active', 'import')
on conflict (id) do nothing;

insert into profile_coverage (organization_id, profile_id, rep_id, role, priority, active, created_by)
values ('d2cc7297-e511-4de6-8f4a-9f7ed81a743f', 'aaaaaaaa-1111-4111-8111-000000000001', '2b4e62fa-91f5-475a-ac48-b50ba37d5760', 'PRIMARY', 1, true, '2b4e62fa-91f5-475a-ac48-b50ba37d5760')
on conflict do nothing;

insert into identity_assignments (organization_id, revenue_identity_id, rep_id, assigned_by)
values ('d2cc7297-e511-4de6-8f4a-9f7ed81a743f', 'aaaaaaaa-1111-4111-8111-000000000002', '2b4e62fa-91f5-475a-ac48-b50ba37d5760', '2b4e62fa-91f5-475a-ac48-b50ba37d5760')
on conflict do nothing;

insert into daily_target_plans (organization_id, revenue_identity_id, activity_type, target_count, targetable, active, created_by)
values ('d2cc7297-e511-4de6-8f4a-9f7ed81a743f', 'aaaaaaaa-1111-4111-8111-000000000002', 'connection_request', 5, true, true, '2b4e62fa-91f5-475a-ac48-b50ba37d5760')
on conflict do nothing;

insert into rep_capacity_settings (organization_id, rep_id, available_minutes, updated_by)
values ('d2cc7297-e511-4de6-8f4a-9f7ed81a743f', '2b4e62fa-91f5-475a-ac48-b50ba37d5760', 60, '2b4e62fa-91f5-475a-ac48-b50ba37d5760')
on conflict (organization_id, rep_id) do update set available_minutes = 60;

-- Handoff fixture: a separate departing rep so the transfer does not disturb
-- the primary profile above.
insert into profiles (id, organization_id, rep_id, platform, label)
values ('aaaaaaaa-4444-4444-8444-000000000004', 'd2cc7297-e511-4de6-8f4a-9f7ed81a743f', 'aaaaaaaa-5555-5555-8555-000000000006', 'linkedin', 'QA Handoff Profile')
on conflict (id) do nothing;

insert into revenue_identities (id, organization_id, slug, identity_name, profile_id, channel, status, source_kind)
values ('aaaaaaaa-4444-4444-8444-000000000005', 'd2cc7297-e511-4de6-8f4a-9f7ed81a743f', 'qa-handoff-identity', 'QA Handoff Identity', 'aaaaaaaa-4444-4444-8444-000000000004', 'linkedin', 'active', 'import')
on conflict (id) do nothing;

insert into profile_coverage (organization_id, profile_id, rep_id, role, priority, active, created_by)
values ('d2cc7297-e511-4de6-8f4a-9f7ed81a743f', 'aaaaaaaa-4444-4444-8444-000000000004', 'aaaaaaaa-5555-5555-8555-000000000006', 'PRIMARY', 1, true, 'aaaaaaaa-5555-5555-8555-000000000006')
on conflict do nothing;

insert into identity_assignments (organization_id, revenue_identity_id, rep_id, assigned_by)
values ('d2cc7297-e511-4de6-8f4a-9f7ed81a743f', 'aaaaaaaa-4444-4444-8444-000000000005', 'aaaaaaaa-5555-5555-8555-000000000006', 'aaaaaaaa-5555-5555-8555-000000000006')
on conflict do nothing;

-- Lead + open follow-up for the ownership journeys.
insert into leads (id, organization_id, company, contact_name, status, owner_rep_id, revenue_identity_id, signal_type, direction, source)
values ('aaaaaaaa-2222-4222-8222-000000000001', 'd2cc7297-e511-4de6-8f4a-9f7ed81a743f', 'QA Lead Co', 'QA Lead Contact', 'contacted', '2b4e62fa-91f5-475a-ac48-b50ba37d5760', 'aaaaaaaa-1111-4111-8111-000000000002', 3, 'outbound', 'linkedin')
on conflict (id) do nothing;

insert into assigned_tasks (organization_id, assignee_rep_id, created_by_rep_id, kind, title, status, lead_id, revenue_identity_id)
values ('d2cc7297-e511-4de6-8f4a-9f7ed81a743f', '2b4e62fa-91f5-475a-ac48-b50ba37d5760', '2b4e62fa-91f5-475a-ac48-b50ba37d5760', 'FOLLOW_UP', 'QA Follow-up on lead', 'OPEN', 'aaaaaaaa-2222-4222-8222-000000000001', 'aaaaaaaa-1111-4111-8111-000000000002')
on conflict do nothing;

-- The MEMBER login for the authorization journey is created through Better Auth
-- (POST /api/auth/sign-up/email {email: qa-member@example.com}) and then:
--   insert into reps (id, name, role, auth_user_id, organization_id, timezone)
--   values ('aaaaaaaa-3333-4333-8333-000000000003', 'QA Member', 'rep', '<auth user id>', 'd2cc7297-e511-4de6-8f4a-9f7ed81a743f', 'UTC');
--   insert into organization_roles (organization_id, person_id, role)
--   values ('d2cc7297-e511-4de6-8f4a-9f7ed81a743f', 'aaaaaaaa-3333-4333-8333-000000000003', 'MEMBER');

-- Executed actions so the admin history heatmap has real cells to show.
insert into action_events (organization_id, actor_type, actor_id, action_type, execution_status, channel, occurred_at, idempotency_key)
values
 ('d2cc7297-e511-4de6-8f4a-9f7ed81a743f','rep','2b4e62fa-91f5-475a-ac48-b50ba37d5760','CONNECTION_SENT','sent','linkedin', now() - interval '1 day', 'qa-hist-1'),
 ('d2cc7297-e511-4de6-8f4a-9f7ed81a743f','rep','2b4e62fa-91f5-475a-ac48-b50ba37d5760','DM_SENT','sent','linkedin', now() - interval '1 day', 'qa-hist-2'),
 ('d2cc7297-e511-4de6-8f4a-9f7ed81a743f','rep','2b4e62fa-91f5-475a-ac48-b50ba37d5760','FOLLOWUP_SENT','sent','linkedin', now() - interval '2 days', 'qa-hist-3')
on conflict do nothing;
