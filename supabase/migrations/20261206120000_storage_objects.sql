-- Object storage backed by Postgres (no Supabase Storage).
--
-- createPostgresStorage (src/lib/storage/postgres-storage.ts) reads and writes
-- public.storage_objects. The table was originally created by hand in
-- production, so a database built from the migration chain alone had no table
-- and every profile/CV upload failed with "Object not found". This migration
-- makes the schema reproducible.
--
-- No RLS: the bucket/path authorisation is enforced by the API routes
-- (profile-sources is scoped by organisation id in the path, proof-cvs by the
-- CV access route). The runtime roles are DML-only.
create table if not exists public.storage_objects (
  id uuid primary key default gen_random_uuid(),
  bucket text not null,
  path text not null,
  data bytea not null,
  content_type text,
  size integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint storage_objects_bucket_path_key unique (bucket, path)
);

create index if not exists storage_objects_bucket_path_idx
  on public.storage_objects (bucket, path);

grant select, insert, update, delete on public.storage_objects to relay_app, relay_service;
