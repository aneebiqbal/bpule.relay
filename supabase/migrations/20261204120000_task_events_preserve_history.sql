-- ACCT-D10 — task history must survive a task row disappearing.
--
-- `task_events_task_id_fkey` was ON DELETE CASCADE, so removing an
-- assigned_tasks row silently erased the immutable record of what happened to
-- it. Nothing in the application deletes tasks today, so restricting the
-- delete loses no behaviour and stops history being destroyed.

begin;

alter table task_events drop constraint if exists task_events_task_id_fkey;

alter table task_events add constraint task_events_task_id_fkey
  foreign key (task_id) references assigned_tasks(id) on delete restrict;

commit;
