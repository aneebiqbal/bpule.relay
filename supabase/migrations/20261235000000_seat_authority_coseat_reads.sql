-- Seat reads for co-operators on the same channel identity.
--
-- `ia_select` only admitted `can_see_rep(rep_id)`, so a plain rep saw their own
-- seat rows and none of the other seats on the identities they work. Every
-- shared-lane rule that counts seats (`loadIdentityChains` consumers: Rep
-- Dashboard, /api/rep/today, the operating plan) then behaved as if the lane had
-- one seat and credited the rep with the whole lane target instead of their
-- allocation. Team and Work Setup count every seat, so owner and rep surfaces
-- disagreed.
--
-- A rep may read the seat rows on any identity where they themselves hold an
-- executing seat. This exposes teammate names and roles on a shared channel —
-- already visible in the team surfaces — and never widens writes or cross-tenant
-- reads. Admins/managers keep their existing `can_see_rep` scope.
--
-- The membership test runs in a `security definer` function: a subquery on
-- `identity_assignments` inside its own select policy recurses.

create or replace function public.has_executing_seat(p_identity uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1
    from public.identity_assignments ia
    where ia.organization_id = (select public.current_org_id())
      and ia.revenue_identity_id = p_identity
      and ia.rep_id = public.current_rep_id()
      and ia.role in ('PRIMARY', 'OPERATOR')
  )
$$;

drop policy if exists "ia_select" on public.identity_assignments;
create policy "ia_select" on public.identity_assignments for select to authenticated
  using (
    organization_id = (select public.current_org_id())
    and (
      public.can_see_rep(rep_id)
      or public.has_executing_seat(revenue_identity_id)
    )
  );
