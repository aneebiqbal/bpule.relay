-- Atomic, conflict-aware responsibility transfer.
--
-- Both canonical transfer paths (rep backup transfer and profile transfer)
-- previously updated rows in a client-side loop: one failing row (for example a
-- second open REVIEW with the same title for the target rep) could leave earlier
-- rows already moved and then surface a generic error. This procedure performs
-- the whole move in one database transaction. It:
--
--   * locks candidate rows and the target's existing open REVIEWs so concurrent
--     transfers cannot double-move or race a uniqueness conflict;
--   * detects open-REVIEW title conflicts up front (preview/dry-run) instead of
--     failing mid-write;
--   * applies ABORT by default (all original records unchanged) or SKIP with an
--     explicit conflict-resolution policy;
--   * preserves `previous_assignee_rep_id` and appends one TASK_REASSIGNED event
--     per moved task with the acting manager as actor;
--   * is idempotent: a retry selects no longer-assigned rows and moves nothing.
--
-- The business uniqueness rule (`assigned_tasks_open_review_key`) is untouched.

create or replace function public.transfer_assigned_tasks(
  p_org uuid,
  p_from uuid,
  p_to uuid,
  p_actor uuid,
  p_task_ids uuid[] default null,
  p_business_date date default null,
  p_profile_id uuid default null,
  p_dry_run boolean default false,
  p_conflict_policy text default 'ABORT'
) returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_task record;
  v_value jsonb;
  v_candidates jsonb := '[]'::jsonb;
  v_moved jsonb := '[]'::jsonb;
  v_conflicts jsonb := '[]'::jsonb;
  v_transferred int := 0;
begin
  if p_to is null
     or (p_from is null and p_profile_id is null)
     or (p_from is not null and p_from = p_to) then
    return jsonb_build_object('status', 'invalid_request', 'transferred', 0);
  end if;

  if not exists (
    select 1 from reps r
    where r.id = p_to and r.organization_id = p_org and r.active
  ) then
    return jsonb_build_object('status', 'invalid_target', 'transferred', 0);
  end if;

  -- Serialize competing writes into the same target before reading candidates.
  perform t.id from assigned_tasks t
   where t.organization_id = p_org
     and t.assignee_rep_id = p_to
     and t.kind = 'REVIEW'
     and t.status in ('OPEN', 'IN_PROGRESS')
   for update;

  for v_task in
    select t.*
      from assigned_tasks t
     where t.organization_id = p_org
       and t.status in ('OPEN', 'IN_PROGRESS', 'WAITING')
       and (p_profile_id is not null or t.assignee_rep_id = p_from)
       and (p_profile_id is null or t.profile_id = p_profile_id)
       and (p_task_ids is null or t.id = any(p_task_ids))
       and (p_business_date is null
            or t.due_at is null
            or t.due_at <= (p_business_date::text || 'T23:59:59.999Z')::timestamptz)
     order by t.id
       for update
  loop
    if v_task.kind = 'REVIEW' and exists (
      select 1 from assigned_tasks e
       where e.organization_id = p_org
         and e.assignee_rep_id = p_to
         and e.kind = 'REVIEW'
         and e.status in ('OPEN', 'IN_PROGRESS')
         and e.title = v_task.title
    ) then
      v_conflicts := v_conflicts || jsonb_build_object(
        'id', v_task.id, 'title', v_task.title, 'reason', 'open_review_exists');
      if coalesce(p_conflict_policy, 'ABORT') <> 'SKIP' then
        -- ABORT: no mutation has happened yet, so every original record stands.
        return jsonb_build_object(
          'status', 'conflict', 'conflicts', v_conflicts, 'transferred', 0);
      end if;
      continue;
    end if;

    v_candidates := v_candidates || jsonb_build_object(
      'id', v_task.id,
      'title', v_task.title,
      'status', v_task.status,
      'kind', v_task.kind,
      'assignee_rep_id', v_task.assignee_rep_id,
      'profile_id', v_task.profile_id,
      'revenue_identity_id', v_task.revenue_identity_id,
      'lead_id', v_task.lead_id,
      'due_at', v_task.due_at
    );
  end loop;

  if p_dry_run then
    return jsonb_build_object(
      'status', 'preview',
      'tasks', v_candidates,
      'conflicts', v_conflicts,
      'count', jsonb_array_length(v_candidates),
      'transferred', 0
    );
  end if;

  for v_value in select value from jsonb_array_elements(v_candidates)
  loop
    update assigned_tasks
       set assignee_rep_id = p_to,
           previous_assignee_rep_id = (v_value->>'assignee_rep_id')::uuid,
           transfer_requested_by = null,
           transfer_requested_to = null,
           transfer_reason = null,
           updated_at = now()
     where id = (v_value->>'id')::uuid
       and organization_id = p_org
       and status in ('OPEN', 'IN_PROGRESS', 'WAITING');

    if found then
      v_transferred := v_transferred + 1;
      insert into task_events (organization_id, task_id, event_type, actor_rep_id, metadata)
      values (
        p_org,
        (v_value->>'id')::uuid,
        'TASK_REASSIGNED',
        p_actor,
        jsonb_build_object(
          'previous_assignee_rep_id', v_value->>'assignee_rep_id',
          'new_assignee_rep_id', p_to,
          'reason', CASE WHEN p_profile_id IS NOT NULL THEN 'Profile responsibility transfer' ELSE 'Authorized backup transfer' END,
          'profile_id', p_profile_id,
          'transfer', true
        )
      );
      v_moved := v_moved || v_value;
    end if;
  end loop;

  return jsonb_build_object(
    'status', 'applied',
    'tasks', v_moved,
    'conflicts', v_conflicts,
    'count', jsonb_array_length(v_moved),
    'transferred', v_transferred
  );
end;
$$;
