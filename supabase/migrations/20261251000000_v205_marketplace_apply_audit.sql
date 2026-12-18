-- RELAY V20.5 — preserve the marketplace approval/apply audit chain.
--
-- `mp_application_order` requires applied_by to be non-null whenever
-- applied_at is set, but the foreign key was `on delete set null`. Deleting a
-- rep who had applied a preparation therefore violated the check and aborted
-- the delete (the V20.4 fixture cleanup hit this). Restrict the delete instead:
-- a rep with an approval or application on record cannot be deleted, only
-- deactivated. The audit chain survives.

alter table marketplace_preparations drop constraint if exists marketplace_preparations_applied_by_fkey;
alter table marketplace_preparations add constraint marketplace_preparations_applied_by_fkey
  foreign key (applied_by) references reps(id) on delete restrict;

alter table marketplace_preparations drop constraint if exists marketplace_preparations_approved_by_fkey;
alter table marketplace_preparations add constraint marketplace_preparations_approved_by_fkey
  foreign key (approved_by) references reps(id) on delete restrict;
