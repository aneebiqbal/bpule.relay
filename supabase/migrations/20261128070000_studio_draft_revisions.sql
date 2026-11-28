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

-- RLS is the authorization boundary. Roles differ between Supabase
-- (authenticated) and the Aiven deployment (relay_app); create the policy for
-- whichever exist. Idempotent: the policy is dropped first.
drop policy if exists "content_draft_revisions_owner" on content_draft_revisions;
do $$
declare
  role_list text;
begin
  select string_agg(role, ', ' order by role) into role_list
  from (
    select 'authenticated'::text as role where exists (select 1 from pg_roles where rolname = 'authenticated')
    union all
    select 'relay_app'::text as role where exists (select 1 from pg_roles where rolname = 'relay_app')
  ) r;
  if role_list is not null then
    execute format(
      'create policy "content_draft_revisions_owner" on content_draft_revisions for all to %s using (organization_id = current_org_id())',
      role_list
    );
  end if;
end
$$;

-- Table-level privileges. The disposable/Aiven bootstrap grants existing
-- tables explicitly, so a new table must grant its own access.
do $$
declare
  role_name text;
begin
  foreach role_name in array array['authenticated', 'relay_app', 'service_role', 'relay_service'] loop
    if exists (select 1 from pg_roles where rolname = role_name) then
      execute format('grant select, insert, update, delete on content_draft_revisions to %I', role_name);
    end if;
  end loop;
end
$$;

comment on table content_draft_revisions is 'Append-only caption snapshots for a Studio draft; newest last.';
comment on column content_drafts.updated_at is 'Last successful autosave, set by the store on every caption write.';
comment on column content_drafts.image_url is 'Generated/attached visual for this draft. Provider URL or data URL.';
