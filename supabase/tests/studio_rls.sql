-- Studio RLS — adversarial certification.
--
-- Execute as the runtime role (`relay_app`) with the identity in
-- `app.current_user_id`, inside a transaction the caller rolls back:
--
--   begin;
--   select set_config('app.current_user_id', $rep, true);
--   \i supabase/tests/studio_rls.sql
--   rollback;
--
-- Every block raises on failure, so a clean run is the assertion. The script
-- is identity-agnostic: it reads `current_org_id()` / `auth.uid()`, so the
-- caller runs it once per role (OWNER, ADMIN, MANAGER, MEMBER) and once as the
-- cross-organization rep.
--
-- Covered tables: content_personas, content_profiles, content_drafts,
-- content_draft_revisions, content_memories, daily_content_ideas,
-- content_draft_review_events (reviewer/approval trail), and the image
-- accounting tables (logs, reservations, daily counters).
--
-- Two properties are asserted per table:
--   1. a row of another organization is INVISIBLE (SELECT returns no rows);
--   2. a direct UPDATE / DELETE aimed at another organization's row affects
--      ZERO rows (the policy WITH CHECK/USING denies the write).

do $$
declare
  t text;
  v int;
  tables text[] := array[
    'content_personas',
    'content_profiles',
    'content_drafts',
    'content_draft_revisions',
    'content_memories',
    'daily_content_ideas',
    'content_draft_review_events',
    'content_image_generation_logs',
    'content_image_reservations',
    'content_image_daily_counters'
  ];
begin
  foreach t in array tables loop
    -- Same-organization rows must be visible to every role.
    execute format('select count(*) from %I where organization_id = current_org_id()', t) into v;
    if v = 0 then
      raise exception '%: same-organization rows are not visible (role=%)', t, current_rep_id();
    end if;

    -- Another organization's rows must be invisible.
    execute format('select count(*) from %I where organization_id <> current_org_id()', t) into v;
    if v <> 0 then
      raise exception '%: % cross-organization rows are visible', t, v;
    end if;
  end loop;
end $$;

-- Direct writes aimed at another organization's row must affect zero rows.
-- `organization_id = organization_id` is a no-op, so a broken policy cannot
-- corrupt data; the transaction is rolled back by the caller regardless.
do $$
declare
  t text;
  v int;
  tables text[] := array[
    'content_personas',
    'content_profiles',
    'content_drafts',
    'content_draft_revisions',
    'content_memories',
    'daily_content_ideas',
    'content_draft_review_events',
    'content_image_generation_logs',
    'content_image_reservations',
    'content_image_daily_counters'
  ];
begin
  foreach t in array tables loop
    execute format(
      'update %I set organization_id = organization_id
        where ctid in (select ctid from %I where organization_id <> current_org_id() limit 1)',
      t, t
    );
    get diagnostics v = row_count;
    if v <> 0 then
      raise exception '%: cross-organization UPDATE affected % rows', t, v;
    end if;

    execute format(
      'delete from %I
        where ctid in (select ctid from %I where organization_id <> current_org_id() limit 1)',
      t, t
    );
    get diagnostics v = row_count;
    if v <> 0 then
      raise exception '%: cross-organization DELETE affected % rows', t, v;
    end if;
  end loop;
end $$;

-- Role-scoped peer access. OWNER/ADMIN may see a colleague's persona and its
-- child rows; MANAGER/MEMBER may see only their own. The assertion branches on
-- `is_org_admin()` so the same script runs for every role.
do $$
declare
  peer_persona uuid;
  v int;
begin
  select id into peer_persona
    from content_personas
   where organization_id = current_org_id()
     and rep_id <> current_rep_id()
   limit 1;

  if peer_persona is null then
    return; -- this org has no peer persona; nothing to differentiate
  end if;

  if is_org_admin() then
    select count(*) into v from content_personas where id = peer_persona;
    if v <> 1 then
      raise exception 'OWNER/ADMIN: same-org peer persona is not visible';
    end if;
  else
    select count(*) into v from content_personas where id = peer_persona;
    if v <> 0 then
      raise exception 'MANAGER/MEMBER: same-org peer persona is visible';
    end if;
  end if;
end $$;

do $$
declare
  peer_persona uuid;
  v int;
  tables text[] := array['content_profiles', 'content_drafts', 'content_memories'];
  t text;
begin
  select id into peer_persona
    from content_personas
   where organization_id = current_org_id()
     and rep_id <> current_rep_id()
   limit 1;

  if peer_persona is null then
    return;
  end if;

  foreach t in array tables loop
    if is_org_admin() then
      execute format('select count(*) from %I where persona_id = $1', t) into v using peer_persona;
      if v < 1 then
        raise exception 'OWNER/ADMIN: same-org peer % rows are not visible', t;
      end if;
    else
      execute format('select count(*) from %I where persona_id = $1', t) into v using peer_persona;
      if v <> 0 then
        raise exception 'MANAGER/MEMBER: same-org peer % rows are visible', t;
      end if;
    end if;
  end loop;
end $$;

-- Reviewer/approval trail: the assigned reviewer is a same-org colleague, so
-- the event rows must be org-scoped exactly like the drafts themselves.
do $$
declare
  v int;
begin
  select count(*) into v from content_draft_review_events where organization_id = current_org_id();
  if v = 0 then
    raise exception 'content_draft_review_events: same-org rows are not visible';
  end if;

  select count(*) into v from content_draft_review_events where organization_id <> current_org_id();
  if v <> 0 then
    raise exception 'content_draft_review_events: cross-org rows are visible';
  end if;
end $$;

-- Image accounting: every table is org-scoped for SELECT/INSERT/UPDATE, and a
-- cross-org write affects zero rows (the append-only ledger has no UPDATE or
-- DELETE policy at all, so the default-deny must return zero rows).
do $$
declare
  t text;
  v int;
  tables text[] := array[
    'content_image_generation_logs',
    'content_image_reservations',
    'content_image_daily_counters'
  ];
begin
  foreach t in array tables loop
    execute format('select count(*) from %I where organization_id = current_org_id()', t) into v;
    if v = 0 then
      raise exception '%: same-org rows are not visible', t;
    end if;

    execute format(
      'update %I set organization_id = organization_id
        where ctid in (select ctid from %I where organization_id <> current_org_id() limit 1)',
      t, t
    );
    get diagnostics v = row_count;
    if v <> 0 then
      raise exception '%: cross-org UPDATE affected % rows', t, v;
    end if;

    execute format(
      'delete from %I
        where ctid in (select ctid from %I where organization_id <> current_org_id() limit 1)',
      t, t
    );
    get diagnostics v = row_count;
    if v <> 0 then
      raise exception '%: cross-org DELETE affected % rows', t, v;
    end if;
  end loop;
end $$;
