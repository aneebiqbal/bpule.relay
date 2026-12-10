-- V14.1: idempotent outcome events.
--
-- Production had 32 `outcomes` rows for 19 replied leads: the same lead/stage
-- recorded several times on one day (double submits of the inbound-reply and
-- email-webhook paths), because `recordProspectReply` inserted with no key.
--
-- One canonical event is (lead_id, stage, UTC calendar day). `event_key` holds
-- that stable key and a PARTIAL unique index makes a repeated write hit
-- ON CONFLICT DO NOTHING. Historical rows keep event_key NULL, so they are
-- preserved and the partial index never sees them.
--
-- Reversible:
--   drop index if exists outcomes_org_event_key_idx;
--   alter table outcomes drop column if exists event_key;

alter table outcomes add column if not exists event_key text;

create unique index if not exists outcomes_org_event_key_idx
  on outcomes (organization_id, event_key)
  where event_key is not null;

comment on column outcomes.event_key is
  'Stable canonical event key (lead_id:stage:UTC-day). NULL on historical rows.';

-- Do NOT backfill historical duplicates: they are preserved as history and the
-- partial index ignores NULL keys. A future dedupe would be a separate, logged,
-- reversible data migration.
