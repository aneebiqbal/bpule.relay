-- BUG-44: saving an Upwork extraction is a distinct, targetable action.
-- New Upwork identities get the "job_extracted" lane from
-- defaultTargetsForChannel(); this backfills identities created before that
-- lane existed, so their next save counts immediately too.
insert into daily_target_plans
  (organization_id, revenue_identity_id, activity_type, target_count, targetable, effective_from, active)
select ri.organization_id, ri.id, 'job_extracted', 10, true, current_date, true
from revenue_identities ri
where ri.channel = 'upwork'
  and ri.status = 'active'
  and not exists (
    select 1
      from daily_target_plans p
     where p.organization_id = ri.organization_id
       and p.revenue_identity_id = ri.id
       and p.activity_type = 'job_extracted'
       and p.active
  )
on conflict do nothing;
