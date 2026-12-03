-- LinkedIn application methods as first-class channels.
--
-- Direct Apply and Easy Apply are how a rep actually applies on LinkedIn; the
-- apply action is the work, and the two have different connect costs. They are
-- stored as their own channel values so targets, coverage and the profile
-- surfaces can treat them independently.
do $$
begin
  if exists (
    select 1 from information_schema.table_constraints
    where table_schema = 'public'
      and table_name = 'revenue_identities'
      and constraint_name = 'revenue_identities_channel_check'
  ) then
    alter table revenue_identities drop constraint revenue_identities_channel_check;
  end if;
exception
  when undefined_table then null;
end $$;

alter table if exists revenue_identities
  add constraint revenue_identities_channel_check
  check (channel in ('linkedin', 'email', 'upwork', 'direct_apply', 'easy_apply', 'other'));
