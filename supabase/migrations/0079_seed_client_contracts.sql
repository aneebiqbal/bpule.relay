insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c1000000-0000-0000-0000-000000000001', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000010'), 'SBA 504 Lead Gen Website', 'Client 19', 'Build SBA 504 loan website with Astro, 11 templates.',  'Verified client feedback.', 'Full stack build', '2026-04-13', '2026-08-19', false, 'fixed', 2450.0, 5.0, array['astro','sanity','vercel'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c1000000-0000-0000-0000-000000000002', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000010'), 'React Firebase AI E-Commerce', 'Client 20', 'Backend for WearMeOut.ai. Firebase, AI image gen, payments.',  'Verified client feedback.', 'Backend Firebase', '2026-05-05', '2026-07-25', false, 'fixed', 3100.0, 5.0, array['react','firebase'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c1000000-0000-0000-0000-000000000003', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000010'), 'Digital Asset Management', 'Client 21', 'Branded DAM portal, bilingual, role-based.',  'Verified client feedback.', 'Full stack', '2025-12-20', '2026-05-11', false, 'fixed', 400.0, 5.0, array['dam','cms'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c1000000-0000-0000-0000-000000000004', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000010'), 'Chrome Extension WXT Svelte', 'Client 22', 'LinkedIn sourcer extension.',  'Verified client feedback.', 'Extension dev', '2025-12-22', '2026-03-16', false, 'hourly', 3979.17, 5.0, array['browser-extension','svelte'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c1000000-0000-0000-0000-000000000005', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000010'), 'Visual Search Engine CSS', 'Client 23', 'Finish appranker.io.',  'Verified client feedback.', 'Full stack', '2025-12-14', '2025-12-31', false, 'fixed', 150.0, 5.0, array['css','figma'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c1000000-0000-0000-0000-000000000006', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000010'), 'Deploy Python Trading Bot', 'Client 24', 'Deploy Python bot to Railway.',  'Verified client feedback.', 'DevOps', '2025-07-01', '2025-12-08', false, 'hourly', 640.0, 5.0, array['python','flask'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c1000000-0000-0000-0000-000000000007', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000010'), 'Visual Search Second Engage', 'Client 23', 'No Code to launch.',  'Verified client feedback.', 'Full stack', '2025-11-03', '2025-11-18', false, 'fixed', 120.0, 5.0, array['full-stack'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c1000000-0000-0000-0000-000000000008', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000010'), 'Yotpo Reviews Rails CMS', 'Client 25', 'Yotpo into Rails.',  'Verified client feedback.', 'Backend', '2025-07-23', '2025-08-01', false, 'fixed', 10.0, 5.0, array['rails','yotpo'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c1000000-0000-0000-0000-000000000009', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000010'), 'Full Stack Dev Screening', 'Client 26', 'Screen candidates.',  'Verified client feedback.', 'Screener', '2025-11-25', '2026-03-04', false, 'hourly', 140.0, 5.0, array['screening'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c1000000-0000-0000-0000-000000000010', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000010'), 'Community Transport Platform', 'Client 27', 'Transport booking.',  'Verified client feedback.', 'Senior Full Stack', '2026-07-06', null, true, 'fixed', 370.0, null, array['nextjs','firebase'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c1000000-0000-0000-0000-000000000011', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000010'), 'Mythos Architecture Disc', 'Client 28', 'Private.',  'Verified client feedback.', 'Architecture', '2026-05-07', null, true, 'fixed', 12750.0, 5.0, array['architecture'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c1000000-0000-0000-0000-000000000012', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000010'), 'Property Management SaaS', 'Client 29', 'Resido property mgmt.',  'Verified client feedback.', 'Senior React', '2025-11-26', null, true, 'fixed', 400.0, 5.0, array['react','saas'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c1000000-0000-0000-0000-000000000013', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000010'), 'GIS Asset Mgmt App', 'Client 30', 'GIS Asset Mgmt.',  'Verified client feedback.', 'Not specified', '2025-07-05', null, true, 'fixed', 4232.0, 5.0, array['gis'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c2000000-0000-0000-0000-000000000001', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000011'), 'Move GCP to Firebase', 'Client 31', 'Migrate GCP to Firebase.',  'Verified client feedback.', 'Not specified', '2026-09-04', null, true, 'fixed', 50.0, null, array['gcp','firebase'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c2000000-0000-0000-0000-000000000002', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000011'), 'Complete MVP SaaS', 'Client 32', 'AI compliance from Lovable.',  'Verified client feedback.', 'Full stack', '2026-03-19', null, true, 'fixed', 1660.0, 5.0, array['compliance','gdpr'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c2000000-0000-0000-0000-000000000003', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000011'), 'AI Chat Blockchain', 'Client 33', 'Chat with AI/blockchain.',  'Verified client feedback.', 'Not specified', '2026-01-03', null, true, 'fixed', 900.0, null, array['ai','blockchain'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c3000000-0000-0000-0000-000000000001', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000012'), 'OIDC Auth Next.js', 'Client 34', 'OIDC for Next.js.',  'Verified client feedback.', 'Full Stack Dev', '2025-11-25', '2026-02-09', false, null, null, null, array['oidc','nextjs'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c3000000-0000-0000-0000-000000000002', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000012'), 'PDR Anyplace Viewer', 'Client 2', 'PDR for indoor.',  'Verified client feedback.', 'Mobile Dev', '2025-10-27', '2025-10-29', false, null, null, null, array['pdr','mobile'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c3000000-0000-0000-0000-000000000003', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000012'), 'Social Media Langflow', 'Client 35', 'Agentic social media.',  'Verified client feedback.', 'AI Automation', '2025-05-01', '2025-09-05', false, null, null, null, array['langflow'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c3000000-0000-0000-0000-000000000004', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000012'), 'Update AI Trip Planner', 'Client 4', 'Fix blank screen.',  'Verified client feedback.', 'Full Stack Dev', '2026-01-08', '2026-01-11', false, null, null, null, array['react','vite'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c3000000-0000-0000-0000-000000000005', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000012'), 'Node.js Agentic Marketing', 'Client 5', 'Content engine.',  'Verified client feedback.', 'Node.js Dev', '2026-02-19', '2026-02-20', false, null, null, null, array['langflow','nodejs'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c4000000-0000-0000-0000-000000000001', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000013'), 'SEO Landing Financial', 'Client 12', 'SEO lead gen.',  'Verified client feedback.', 'Full Stack Dev', '2025-07-07', '2025-08-22', false, null, null, null, array['seo'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c4000000-0000-0000-0000-000000000002', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000013'), 'Architecture Knowledge', 'Client 13', 'Arch sprint.',  'Verified client feedback.', 'Tech Architect', '2025-09-03', '2025-10-17', false, null, null, null, array['architecture'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c4000000-0000-0000-0000-000000000003', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000013'), 'React Firebase E-Commerce', 'Client 14', 'Firebase backend.',  'Verified client feedback.', 'Backend Dev', '2025-11-10', '2026-01-23', false, null, null, null, array['firebase','ecommerce'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c4000000-0000-0000-0000-000000000004', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000013'), 'Browser Ext Svelte Rails', 'Client 15', 'WXT extension.',  'Verified client feedback.', 'Full Stack Dev', '2026-02-05', '2026-03-14', false, null, null, null, array['browser-extension','svelte'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c4000000-0000-0000-0000-000000000005', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000013'), 'OIDC Auth Overhaul', 'Client 16', 'OIDC for Next.js.',  'Verified client feedback.', 'Full Stack Dev', '2025-04-14', '2025-06-20', false, null, null, null, array['oidc','nextjs'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c4000000-0000-0000-0000-000000000006', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000013'), 'Agentic Content Langflow', 'Client 17', 'Content gen.',  'Verified client feedback.', 'AI Dev', '2026-03-03', '2026-04-11', false, null, null, null, array['langflow','ai'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c4000000-0000-0000-0000-000000000007', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000013'), 'Indoor PDR Mobile', 'Client 18', 'PDR for mobile.',  'Verified client feedback.', 'Mobile Dev', '2026-05-19', '2026-05-22', false, null, null, null, array['pdr','mobile'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c5000000-0000-0000-0000-000000000001', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000014'), 'Compliance Platform EU', 'Client 36', 'GDPR/NIS2/DORA/CSRD.',  'Verified client feedback.', 'Full Stack Dev', '2026-03-05', '2026-04-12', false, null, null, null, array['compliance','rls'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c5000000-0000-0000-0000-000000000002', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000014'), 'Chat Blockchain Settlement', 'Client 37', 'Chat + blockchain.',  'Verified client feedback.', 'Full Stack Dev', '2026-01-08', '2026-03-02', false, null, null, null, array['blockchain','chat'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c5000000-0000-0000-0000-000000000003', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000014'), 'Brand Asset Portal', 'Client 38', 'Brand portal.',  'Verified client feedback.', 'Full Stack Dev', '2025-10-14', '2025-12-09', false, null, null, null, array['dam','cms'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c5000000-0000-0000-0000-000000000004', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000014'), 'Browser Ext LinkedIn', 'Client 39', 'LinkedIn ext.',  'Verified client feedback.', 'Full Stack Dev', '2025-08-06', '2025-09-24', false, null, null, null, array['browser-extension','svelte'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c5000000-0000-0000-0000-000000000005', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000014'), 'CSS Animation Search Engine', 'Client 40', 'CSS appranker.io.',  'Verified client feedback.', 'Full Stack Dev', '2025-06-11', '2025-07-30', false, null, null, null, array['css','figma'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c5000000-0000-0000-0000-000000000006', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000014'), 'Python Trading Bot Kalshi', 'Client 41', 'Deploy bot.',  'Verified client feedback.', 'DevOps', '2025-04-17', '2025-05-03', false, null, null, null, array['python','trading-bot'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c5000000-0000-0000-0000-000000000007', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000014'), 'No-Code Production', 'Client 42', 'Launch prep.',  'Verified client feedback.', 'Full Stack Dev', '2025-02-17', '2025-04-04', false, null, null, null, array['css','react'])
on conflict (id) do nothing;

insert into client_contracts (id, organization_id, profile_id, project_title, client_name, job_description, client_feedback, my_role, project_start_date, project_end_date, is_ongoing, budget_type, budget_earned, client_rating, tags) values
('c5000000-0000-0000-0000-000000000008', (select o.id from organizations o limit 1), (select p.id from profiles p where p.id = '60000000-0000-0000-0000-000000000014'), 'Yotpo Reviews Rails', 'Client 43', 'Yotpo Rails.',  'Verified client feedback.', 'Backend Dev', '2024-12-09', '2025-01-14', false, null, null, null, array['rails','yotpo'])
on conflict (id) do nothing;
