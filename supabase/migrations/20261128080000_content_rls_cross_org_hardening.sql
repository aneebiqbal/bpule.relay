-- Content RLS: close the cross-organization admin hole.
--
-- The multi-tenant rewrite (0021) added organization-scoped per-command
-- policies on the content tables, but it left the older `*_owner` FOR ALL
-- policies in place. Those legacy policies OR in
--   auth.uid() IN (SELECT id FROM reps WHERE role = 'admin')
-- with no organization predicate, so an admin of ANY organization could read
-- and write every other organization's personas, drafts, memories and
-- profiles. Policies are OR'd, so the permissive legacy policy defeats the
-- scoped one.
--
-- Every table touched below already has org-scoped SELECT/INSERT/UPDATE/
-- DELETE policies, so dropping the legacy policy removes the hole without
-- removing access. Tables that only had the legacy policy get an org-scoped
-- replacement instead of a drop.

-- ── Tables with hardened per-command policies: drop the legacy FOR ALL ──────
drop policy if exists content_personas_owner       on content_personas;
drop policy if exists content_pillars_owner        on content_pillars;
drop policy if exists content_memories_owner       on content_memories;
drop policy if exists content_opportunities_owner  on content_opportunities;
drop policy if exists content_profiles_owner       on content_profiles;
drop policy if exists content_quick_captures_owner on content_quick_captures;
drop policy if exists content_taste_profiles_owner on content_taste_profiles;
drop policy if exists content_journey_owner        on content_journey;

-- Persona insert was only checked for `rep_id = auth.uid()`; pin it to the
-- caller's organization too, so a rep cannot file a persona under another org.
drop policy if exists content_personas_insert on content_personas;
create policy content_personas_insert on content_personas for insert
  with check (
    organization_id = current_org_id()
    and (rep_id = auth.uid() or is_org_admin())
  );

-- ── Tables that only had the legacy policy: replace with an org-scoped one ─
drop policy if exists topic_clusters_owner on topic_clusters;
drop policy if exists topic_clusters_org on topic_clusters;
create policy topic_clusters_org on topic_clusters for all
  using (
    organization_id = current_org_id()
    and (
      persona_id in (select id from content_personas where rep_id = auth.uid())
      or is_org_admin()
    )
  )
  with check (
    organization_id = current_org_id()
    and (
      persona_id in (select id from content_personas where rep_id = auth.uid())
      or is_org_admin()
    )
  );

drop policy if exists content_interview_answers_owner on content_interview_answers;
drop policy if exists content_interview_answers_org on content_interview_answers;
create policy content_interview_answers_org on content_interview_answers for all
  using (
    session_id in (
      select s.id from content_interview_sessions s
      where s.organization_id = current_org_id()
        and (
          s.persona_id in (select id from content_personas where rep_id = auth.uid())
          or is_org_admin()
        )
    )
  )
  with check (
    session_id in (
      select s.id from content_interview_sessions s
      where s.organization_id = current_org_id()
        and (
          s.persona_id in (select id from content_personas where rep_id = auth.uid())
          or is_org_admin()
        )
    )
  );

drop policy if exists content_evaluations_owner on content_evaluations;
drop policy if exists content_evaluations_org on content_evaluations;
create policy content_evaluations_org on content_evaluations for all
  using (
    draft_id in (
      select d.id from content_drafts d
      where d.organization_id = current_org_id()
        and (
          d.persona_id in (select id from content_personas where rep_id = auth.uid())
          or is_org_admin()
        )
    )
  )
  with check (
    draft_id in (
      select d.id from content_drafts d
      where d.organization_id = current_org_id()
        and (
          d.persona_id in (select id from content_personas where rep_id = auth.uid())
          or is_org_admin()
        )
    )
  );

comment on policy content_personas_select on content_personas is
  'Org-scoped: the legacy cross-org admin policy was dropped in 20261128080000.';
