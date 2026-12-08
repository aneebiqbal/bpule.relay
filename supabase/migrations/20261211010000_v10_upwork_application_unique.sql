-- ============================================================================
-- V10: one canonical Upwork application per job.
--
-- The V5.1 backfill created `upwork_applications_job_id_key` out of band; this
-- numbered migration adds the canonical named index so fresh databases and the
-- migration chain agree. Idempotent.
--
-- Duplicate job_ids are never deleted or merged here. A unique index cannot be
-- built while duplicates exist, so the guard below fails loudly and names the
-- duplicate count instead of silently producing a partial index. Resolve the
-- duplicates (two applications for one job) and re-run.
-- ============================================================================

do $$
declare
  duplicate_groups integer;
begin
  select count(*) into duplicate_groups
  from (
    select job_id
    from upwork_applications
    group by job_id
    having count(*) > 1
  ) duplicates;

  if duplicate_groups > 0 then
    raise exception 'upwork_applications has % duplicate job_id group(s); resolve them before creating ua_one_per_job_idx', duplicate_groups;
  end if;
end
$$;

create unique index if not exists ua_one_per_job_idx on upwork_applications (job_id);
