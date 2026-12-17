-- RELAY V20 — channel library templates.
--
-- The admin can configure any researched business channel without an
-- application-code change. This migration only widens the closed template
-- vocabulary; no existing row is rewritten and no history is reinterpreted.
--
-- `direct-apply` and `easy-apply` become built-in system channels so the
-- legacy `revenue_identities.channel` enum values (`direct_apply`,
-- `easy_apply`) resolve to a canonical channel instead of an unknown one.

alter table execution_channels drop constraint if exists execution_channels_template_check;
alter table execution_channels add constraint execution_channels_template_check
  check (template in (
    'linkedin', 'upwork', 'email', 'direct_apply', 'easy_apply',
    'contra', 'fiverr', 'freelancer', 'peopleperhour', 'guru', 'toptal',
    'arc', 'lemon_io', 'malt', 'referrals', 'agency',
    'linkedin_company', 'github', 'clutch', 'personal_website',
    'company_website', 'newsletter', 'seo_ai_search', 'communities',
    'research', 'profile_optimization', 'portfolio_development',
    'proposal_preparation', 'client_retention', 'renewals', 'content',
    'training', 'direct_replies', 'custom'
  ));

-- ── Direct Apply / Easy Apply system channels ───────────────────────────────
insert into execution_channels (organization_id, slug, name, description, template, operation_mode, enabled)
values
  (null, 'direct-apply', 'Direct Apply', 'Company careers pages, job boards and approved feeds, applied by a human.', 'direct_apply', 'manual_evidence', true),
  (null, 'easy-apply', 'Easy Apply', 'LinkedIn Easy Apply submissions through an assigned profile.', 'easy_apply', 'manual_evidence', true)
on conflict do nothing;

insert into execution_activity_definitions
  (channel_id, organization_id, key, label, description, counting_mode, evidence_policy, targetable, enabled, effort_minutes, recording_modes, outcome_class)
select c.id, null, v.key, v.label, v.description, v.counting_mode, v.evidence_policy, v.targetable, true, v.effort_minutes, v.recording_modes::text[], v.outcome_class
from execution_channels c
join (values
  ('direct-apply', 'opportunity_captured', 'Opportunities captured', 'One unique opportunity persisted.', 'distinct_prospect', 'internal_record', true, 3, '{manual}', 'research'),
  ('direct-apply', 'application_prepared', 'Applications prepared', 'One application draft prepared. Never a confirmed submission.', 'completed_task', 'internal_record', true, 15, '{manual}', 'preparation'),
  ('direct-apply', 'application_submitted', 'Applications confirmed submitted', 'One application confirmed submitted externally by a human.', 'approved_manual_external', 'human_confirmation', true, 5, '{manual}', 'execution'),
  ('direct-apply', 'reply_handled', 'Replies handled', 'One inbound reply reviewed and actioned.', 'unique_verified_event', 'human_confirmation', false, 2, '{manual}', 'outcome'),
  ('easy-apply', 'application', 'Easy Apply submissions', 'One Easy Apply submission confirmed by a human.', 'approved_manual_external', 'human_confirmation', true, 5, '{manual}', 'execution'),
  ('easy-apply', 'opportunity_captured', 'Opportunities captured', 'One unique opportunity persisted.', 'distinct_prospect', 'internal_record', true, 2, '{manual}', 'research')
) as v(channel_slug, key, label, description, counting_mode, evidence_policy, targetable, effort_minutes, recording_modes, outcome_class)
  on c.slug = v.channel_slug
where c.organization_id is null
on conflict do nothing;

comment on constraint execution_channels_template_check on execution_channels is
  'Closed template vocabulary sourced from src/lib/execution/channel-library.ts.';
