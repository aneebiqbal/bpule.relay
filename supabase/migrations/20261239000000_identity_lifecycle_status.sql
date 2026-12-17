-- Identity lifecycle statuses.
--
-- `setIdentityLifecycle` has always written 'inactive' and 'suspended', and the
-- canonical readers already treat any non-'active' channel as non-executable,
-- but the stored check constraint only allowed ('active', 'archived'). Every
-- pause/suspend therefore failed at the database. Widen the allowed set; this
-- changes no existing row and deletes nothing.
alter table public.revenue_identities drop constraint if exists revenue_identities_status_check;
alter table public.revenue_identities add constraint revenue_identities_status_check
  check (status in ('active', 'inactive', 'suspended', 'archived'));
