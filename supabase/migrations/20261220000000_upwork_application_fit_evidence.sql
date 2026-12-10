-- Upwork application qualification evidence.
--
-- fit_score / fit_reason / risks have existed since the original applications
-- table but nothing ever wrote them, so every production row was null/empty.
-- The apply route now persists them; profile_match is new. The retrospective
-- flag separates evidence computed at submission from evidence repaired later
-- by scripts/upwork-backfill-application-fit.ts.

begin;

alter table upwork_applications
  add column if not exists profile_match jsonb,
  add column if not exists fit_evidence_retrospective boolean not null default false;

drop function if exists public.submit_upwork_application(
  uuid, uuid, uuid, uuid, uuid, text, text, text, jsonb, jsonb, integer, integer
);

create or replace function public.submit_upwork_application(
  p_org_id uuid,
  p_job_id uuid,
  p_rep_id uuid,
  p_revenue_identity_id uuid,
  p_person_profile_id uuid,
  p_proposal_text text,
  p_model_tier text,
  p_prompt_version text,
  p_proof_refs jsonb,
  p_screening_answers jsonb,
  p_connects_spent integer,
  p_boost_connects integer,
  p_fit_score integer,
  p_fit_reason text,
  p_risks jsonb,
  p_profile_match jsonb
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_version_id uuid;
  v_application_id uuid;
begin
  -- Org boundary: the job, the acting rep and the identity must all belong to
  -- p_org_id. A foreign id is indistinguishable from a missing one.
  if not exists (select 1 from upwork_jobs where id = p_job_id and organization_id = p_org_id) then
    raise exception 'JOB_NOT_FOUND';
  end if;
  if not exists (select 1 from reps where id = p_rep_id and organization_id = p_org_id) then
    raise exception 'REP_NOT_FOUND';
  end if;
  if p_revenue_identity_id is not null
     and not exists (select 1 from revenue_identities where id = p_revenue_identity_id and organization_id = p_org_id) then
    raise exception 'IDENTITY_NOT_FOUND';
  end if;
  if p_person_profile_id is not null
     and not exists (select 1 from profiles where id = p_person_profile_id and organization_id = p_org_id) then
    raise exception 'PROFILE_NOT_FOUND';
  end if;

  select id into v_application_id from upwork_applications where job_id = p_job_id;
  if v_application_id is not null then
    return v_application_id;
  end if;

  insert into upwork_proposal_versions
    (organization_id, job_id, rep_id, profile_id, revenue_identity_id, proposal_text, model_tier, prompt_version, proof_refs, screening_answers)
  values
    (p_org_id, p_job_id, p_rep_id, p_person_profile_id, p_revenue_identity_id, p_proposal_text, p_model_tier, p_prompt_version, coalesce(p_proof_refs, '[]'::jsonb), coalesce(p_screening_answers, '[]'::jsonb))
  returning id into v_version_id;

  insert into upwork_applications
    (organization_id, job_id, rep_id, person_profile_id, revenue_identity_id,
     submitted_at, proposal_text, proposal_version_id, connects_spent, boost_connects, screening_answers,
     fit_score, fit_reason, risks, profile_match, fit_evidence_retrospective, status)
  values
    (p_org_id, p_job_id, p_rep_id, p_person_profile_id, p_revenue_identity_id,
     now(), p_proposal_text, v_version_id, p_connects_spent, coalesce(p_boost_connects, 0), coalesce(p_screening_answers, '[]'::jsonb),
     p_fit_score, p_fit_reason, coalesce(p_risks, '[]'::jsonb), p_profile_match, false, 'submitted')
  returning id into v_application_id;

  update upwork_jobs
    set status = 'APPLIED',
        revenue_identity_id = coalesce(p_revenue_identity_id, revenue_identity_id),
        connects_used = coalesce(p_connects_spent, connects_used),
        updated_at = now()
    where id = p_job_id and organization_id = p_org_id;

  return v_application_id;
exception when unique_violation then
  select id into v_application_id from upwork_applications where job_id = p_job_id;
  return v_application_id;
end;
$$;

revoke execute on function public.submit_upwork_application(
  uuid, uuid, uuid, uuid, uuid, text, text, text, jsonb, jsonb, integer, integer, integer, text, jsonb, jsonb
) from public;
grant execute on function public.submit_upwork_application(
  uuid, uuid, uuid, uuid, uuid, text, text, text, jsonb, jsonb, integer, integer, integer, text, jsonb, jsonb
) to authenticated, service_role;

commit;
