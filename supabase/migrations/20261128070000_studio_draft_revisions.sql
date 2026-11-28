-- Studio: durable draft revisions + last-save timestamp + generated image.
--
-- content_drafts had no updated_at, so the editor could not show a real
-- "saved at" time, could not detect a concurrent edit, and a rep who lost
-- their last keystroke had nothing to recover from. Revisions are append-only
-- snapshots of the caption, written by the store on every autosave.

alter table content_drafts
  add column if not exists updated_at timestamptz not null default now(),
  add column if not exists image_url text;

create table if not exists content_draft_revisions (
  id              uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  draft_id        uuid not null references content_drafts(id) on delete cascade,
  caption         text not null,
  created_at      timestamptz not null default now()
);

create index if not exists content_draft_revisions_draft_idx
  on content_draft_revisions (draft_id, created_at desc);
create index if not exists content_draft_revisions_org_idx
  on content_draft_revisions (organization_id);

alter table content_draft_revisions enable row level security;

-- RLS is the authorization boundary, and revisions are append-only:
--     select / insert  -> the application roles, for their own personas' drafts
--     delete           -> services only (retention prune)
--     update           -> nobody (no policy; no grant)
-- Roles differ between Supabase (authenticated) and Aiven (relay_app); the
-- policies are created for whichever exist. Idempotent.
drop policy if exists "content_draft_revisions_owner" on content_draft_revisions;
drop policy if exists "content_draft_revisions_select" on content_draft_revisions;
drop policy if exists "content_draft_revisions_insert" on content_draft_revisions;
drop policy if exists "content_draft_revisions_delete" on content_draft_revisions;
drop policy if exists "content_draft_revisions_service_delete" on content_draft_revisions;
do $$
declare
  app_roles text;
  service_roles text;
begin
  select string_agg(role, ', ' order by role) into app_roles
  from (
    select 'authenticated'::text as role where exists (select 1 from pg_roles where rolname = 'authenticated')
    union all
    select 'relay_app'::text as role where exists (select 1 from pg_roles where rolname = 'relay_app')
  ) r;
  select string_agg(role, ', ' order by role) into service_roles
  from (
    select 'service_role'::text as role where exists (select 1 from pg_roles where rolname = 'service_role')
    union all
    select 'relay_service'::text as role where exists (select 1 from pg_roles where rolname = 'relay_service')
  ) r;

  if app_roles is not null then
    -- Same ownership predicate content_drafts uses, resolved through the draft:
    -- a rep can only read/append revisions for a persona they own. Retention
    -- deletion stays service-only (no app policy, no app grant).
    execute format('create policy "content_draft_revisions_select" on content_draft_revisions for select to %s using (organization_id = current_org_id() and (draft_id in (select id from content_drafts where persona_id in (select id from content_personas where rep_id = auth.uid())) or is_org_admin()))', app_roles);
    execute format('create policy "content_draft_revisions_insert" on content_draft_revisions for insert to %s with check (organization_id = current_org_id() and (draft_id in (select id from content_drafts where persona_id in (select id from content_personas where rep_id = auth.uid())) or is_org_admin()))', app_roles);
  end if;
  if service_roles is not null then
    execute format('create policy "content_draft_revisions_service_delete" on content_draft_revisions for delete to %s using (organization_id = current_org_id())', service_roles);
  end if;
end
$$;

-- Table-level privileges. The disposable/Aiven bootstrap grants existing
-- tables explicitly, so a new table must grant its own access. No update
-- privilege is granted: the table is append-only.
do $$
declare
  role_name text;
begin
  foreach role_name in array array['authenticated', 'relay_app'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke update, delete on content_draft_revisions from %I', role_name);
      execute format('grant select, insert on content_draft_revisions to %I', role_name);
    end if;
  end loop;
  foreach role_name in array array['service_role', 'relay_service'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('revoke update on content_draft_revisions from %I', role_name);
      execute format('grant select, insert, delete on content_draft_revisions to %I', role_name);
    end if;
  end loop;
end
$$;

comment on table content_draft_revisions is 'Append-only caption snapshots for a Studio draft; newest last.';
comment on column content_drafts.updated_at is 'Last successful autosave, set by the store on every caption write.';
comment on column content_drafts.image_url is 'Generated/attached visual for this draft. Provider URL or data URL.';
