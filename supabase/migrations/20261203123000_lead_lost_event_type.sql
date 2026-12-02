-- ENH-01 — recording "Lead Lost" emitted no action event at all, so the
-- outcome never appeared in Activity History, Manager Home or the team
-- activity feed (all of which list LEAD_LOST).
--
-- The event type was missing from both the TypeScript union and the database
-- CHECK constraint, so the fix needs the schema widened too. Additive only:
-- every existing value stays valid and no row changes.
--
-- Written in the same `action_type in (...)` shape as the earlier constraint
-- migrations so the schema-parity contract keeps parsing the latest definition.

begin;

alter table action_events drop constraint if exists action_events_action_type_check;

alter table action_events add constraint action_events_action_type_check
  check (action_type in (
    'LEAD_EXTRACTED','CONNECTION_PREPARED','CONNECTION_SENT','DM_PREPARED','DM_SENT',
    'FOLLOWUP_SENT','REPLY_SENT','REPLY_RECEIVED','LEAD_REFERRED','PROFILE_RECOMMENDED',
    'UPWORK_JOB_EXTRACTED','UPWORK_JOB_SAVED','UPWORK_PROPOSAL_PREPARED','UPWORK_APPLIED',
    'UPWORK_APPLICATION_SUBMITTED','UPWORK_FOLLOWUP_SENT','UPWORK_CLIENT_REPLIED',
    'UPWORK_INTERVIEW','UPWORK_WON','UPWORK_LOST','UPWORK_ARCHIVED','UPWORK_DELETED',
    'OPPORTUNITY_CREATED','MEETING_BOOKED','CLIENT_WON','LEAD_ARCHIVED',
    'RECOMMENDATION_SHOWN','RECOMMENDATION_ACTED','PROSPECT_DISCOVERED',
    'PROSPECT_QUALIFIED','EMAIL_ENRICHED','EMAIL_VERIFIED','EMAIL_SENT',
    'LEAD_PROFILE_ASSIGNED','LEAD_PROFILE_CHANGED','LEAD_REASSIGNED',
    'LEAD_LOST'
  ));

commit;
