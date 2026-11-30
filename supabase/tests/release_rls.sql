-- Studio V3 release — RLS / privilege certification.
--
-- Execute as the runtime role (`relay_app`) with the identity in
-- `app.current_user_id`, inside a transaction the caller rolls back:
--
--   begin;
--   select set_config('app.current_user_id', $rep, true);
--   \i supabase/tests/release_rls.sql
--   rollback;
--
-- Every block raises on failure, so a clean run is the assertion. The script
-- is identity-agnostic: it reads `current_org_id()` / `current_rep_id()`, so
-- the caller runs it once per role (OWNER, ADMIN, MANAGER, MEMBER) and once as
-- the cross-organization rep.
--
-- Covered tables:
--   content_drafts                    (new reviewer columns)
--   content_draft_revisions           (append-only snapshots)
--   content_draft_review_events       (attribution trail)
--   content_image_generation_logs     (append-only ledger)
--   content_image_reservations        (mutable quota slot)
--   content_image_daily_counters      (atomic counter)
--   content_research_runs             (durable runs)
--
-- Properties asserted:
--   1. same-organization rows are visible;
--   2. another organization's rows are invisible;
--   3. a cross-organization UPDATE / DELETE affects ZERO rows;
--   4. the append-only surfaces reject mutation (revisions, image ledger,
--      review events);
--   5. the new `content_drafts` columns read sensibly for pre-existing rows.

do $$
declare
  t text;
  v int;
  tables text[] := array[
    'content_drafts',
    'content_draft_revisions',
    'content_draft_review_events',
    'content_image_generation_logs',
    'content_image_reservations',
    'content_image_daily_counters',
    'content_research_runs'
  ];
begin
  foreach t in array tables loop
    execute format('select count(*) from %I where organization_id = current_org_id()', t) into v;
    if v = 0 then
      raise exception '%: same-organization rows are not visible (rep=%)', t, current_rep_id();
    end if;

    execute format('select count(*) from %I where organization_id <> current_org_id()', t) into v;
    if v <> 0 then
      raise exception '%: % cross-organization rows are visible', t, v;
    end if;
  end loop;
end $$;

-- Cross-organization writes must affect zero rows. `organization_id =
-- organization_id` is a no-op, so a broken policy cannot corrupt data; the
-- caller rolls the transaction back regardless.
do $$
declare
  t text;
  v int;
  tables text[] := array[
    'content_drafts',
    'content_draft_revisions',
    'content_draft_review_events',
    'content_image_generation_logs',
    'content_image_reservations',
    'content_image_daily_counters',
    'content_research_runs'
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

-- Append-only surfaces. Revisions and the image ledger have no UPDATE policy;
-- the review-event trail is documented as append-only and must reject both
-- UPDATE and DELETE. A non-zero row count here is a policy defect, not a data
-- problem.
do $$
declare
  v int;
begin
  update content_draft_revisions set caption = caption
    where organization_id = current_org_id();
  get diagnostics v = row_count;
  if v <> 0 then
    raise exception 'content_draft_revisions is mutable: UPDATE affected % rows', v;
  end if;

  update content_image_generation_logs set prompt_hash = prompt_hash
    where organization_id = current_org_id();
  get diagnostics v = row_count;
  if v <> 0 then
    raise exception 'content_image_generation_logs is mutable: UPDATE affected % rows', v;
  end if;

  delete from content_image_generation_logs where organization_id = current_org_id();
  get diagnostics v = row_count;
  if v <> 0 then
    raise exception 'content_image_generation_logs is mutable: DELETE affected % rows', v;
  end if;

  delete from content_image_reservations where organization_id = current_org_id();
  get diagnostics v = row_count;
  if v <> 0 then
    raise exception 'content_image_reservations: DELETE affected % rows (no delete policy expected)', v;
  end if;

  delete from content_image_daily_counters where organization_id = current_org_id();
  get diagnostics v = row_count;
  if v <> 0 then
    raise exception 'content_image_daily_counters: DELETE affected % rows (no delete policy expected)', v;
  end if;

  update content_draft_review_events set note = note
    where organization_id = current_org_id();
  get diagnostics v = row_count;
  if v <> 0 then
    raise exception 'content_draft_review_events is mutable: UPDATE affected % rows (migration documents append-only)', v;
  end if;

  delete from content_draft_review_events where organization_id = current_org_id();
  get diagnostics v = row_count;
  if v <> 0 then
    raise exception 'content_draft_review_events is mutable: DELETE affected % rows (migration documents append-only)', v;
  end if;
end $$;

-- The new collaboration columns are additive and defaulted: a draft written
-- before the release (or by a caller that omits them) reads as "no reviewer,
-- never submitted".
do $$
declare
  v text;
  n uuid;
begin
  select review_status into v from content_drafts
    where organization_id = current_org_id() limit 1;
  if v is distinct from 'none' then
    raise exception 'content_drafts.review_status does not read as none for a legacy row (got %)', v;
  end if;

  select reviewer_id into n from content_drafts
    where organization_id = current_org_id() limit 1;
  if n is not null then
    raise exception 'content_drafts.reviewer_id is not null for a legacy row';
  end if;
end $$;
