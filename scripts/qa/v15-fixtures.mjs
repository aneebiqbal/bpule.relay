/**
 * V15 design-QA fixtures — isolated organizations for authenticated journeys.
 *
 *   RELAY_STAGING_DATABASE=relay_v15_design node scripts/qa/v15-fixtures.mjs
 *
 * Targets only the disposable LOCAL staging cluster. Deletes and re-seeds just
 * the two fixed V15 fixture orgs; every other database is untouched.
 */
import pg from 'pg'
import { hashPassword } from 'better-auth/crypto'

const URL = process.env.RELAY_STAGING_DATABASE_URL ?? 'postgres://mac@127.0.0.1:5433/relay_v15_design'
if (/aivencloud|relay_prod/i.test(URL)) {
  console.error(`refusing a non-local fixture target: ${URL}`)
  process.exit(2)
}
const PASSWORD = 'staging-password-1'

const id = (head, n) => `${head.padEnd(8, '0').slice(0, 8)}-4000-8000-0000-${String(n).padStart(12, '0')}`
export const ORG_A = id('0a', 1)
export const ORG_B = id('0b', 1)

const db = new pg.Client({ connectionString: URL })
await db.connect()

async function reset() {
  // Child-first, scoped to the fixture orgs only.
  await db.query(`delete from task_events where organization_id in ($1,$2)`, [ORG_A, ORG_B])
  await db.query(`delete from assigned_tasks where organization_id in ($1,$2)`, [ORG_A, ORG_B])
  await db.query(`delete from action_events where organization_id in ($1,$2)`, [ORG_A, ORG_B])
  // Every other lead-dependent table must go before `leads`, or the delete fails
  // on a foreign key and the reseed silently keeps the previous run's rows.
  for (const table of [
    'outcomes',
    'captured_prospects',
    'client_contracts',
    'contact_points',
    'email_messages',
    'email_send_attempts',
    'email_suppressions',
    'few_shot_wins',
    'golden_set',
    'intelligence_samples',
    'message_feedback',
    'opportunity_dossiers',
    'prepared_email_drafts',
    'profile_opportunity_matches',
    'sales_memory',
    'scoring_feedback',
    'scoring_labels',
    'scoring_shadow_decisions',
    'sender_confirmations',
    'signal_events',
  ]) {
    await db.query(`delete from ${table} where organization_id in ($1,$2)`, [ORG_A, ORG_B])
  }
  await db.query(`delete from messages where organization_id in ($1,$2)`, [ORG_A, ORG_B])
  await db.query(
    `delete from help_requests where lead_id in (select id from leads where organization_id in ($1,$2))`,
    [ORG_A, ORG_B],
  )
  await db.query(`delete from conversation_states where organization_id in ($1,$2)`, [ORG_A, ORG_B])
  await db.query(`delete from leads where organization_id in ($1,$2)`, [ORG_A, ORG_B])
  await db.query(`delete from identity_assignments where organization_id in ($1,$2)`, [ORG_A, ORG_B])
  await db.query(`delete from profile_coverage where organization_id in ($1,$2)`, [ORG_A, ORG_B])
  await db.query(`delete from coverage_assignments where organization_id in ($1,$2)`, [ORG_A, ORG_B])
  await db.query(`delete from daily_plan_allocations where organization_id in ($1,$2)`, [ORG_A, ORG_B])
  await db.query(`delete from daily_target_plans where organization_id in ($1,$2)`, [ORG_A, ORG_B])
  await db.query(`delete from revenue_identities where organization_id in ($1,$2)`, [ORG_A, ORG_B])
  await db.query(`delete from profiles where organization_id in ($1,$2)`, [ORG_A, ORG_B])
  await db.query(`delete from voice_profiles where organization_id in ($1,$2)`, [ORG_A, ORG_B])
  await db.query(`delete from organization_roles where organization_id in ($1,$2)`, [ORG_A, ORG_B])
  await db.query(`delete from reps where organization_id in ($1,$2)`, [ORG_A, ORG_B])
  await db.query(`delete from organizations where id in ($1,$2)`, [ORG_A, ORG_B])
  await db.query("set session_replication_role = 'origin'")
  await db.query(
    `delete from neon_auth.session where "userId"::text like '0a%' or "userId"::text like '0b%'`,
  )
  await db.query(
    `delete from neon_auth.account where "userId"::text like '0a%' or "userId"::text like '0b%'`,
  )
  await db.query(`delete from neon_auth.user where id::text like '0a%' or id::text like '0b%'`)
}

async function user(email, name, repId, { banned = false } = {}) {
  const hash = await hashPassword(PASSWORD)
  await db.query(
    `insert into neon_auth."user" (id, name, email, "emailVerified", banned, "createdAt", "updatedAt")
     values ($1,$2,$3,true,$4,now(),now()) on conflict (id) do update set email = excluded.email`,
    [repId, name, email, banned],
  )
  await db.query(
    `insert into neon_auth.account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
     values ($1,$2,'credential',$4,$3,now(),now())
     on conflict ("accountId","providerId") do update set password = excluded.password`,
    [repId, repId, hash, repId],
  )
}

async function main() {
  await reset()
  const people = [
    ['owner', 1, 'A Owner', 'admin', 'OWNER'],
    ['admin', 2, 'A Admin', 'admin', 'ADMIN'],
    ['manager', 3, 'A Manager', 'rep', 'MANAGER'],
    ['member', 4, 'A Member', 'rep', 'MEMBER'],
    ['suspended', 5, 'A Suspended', 'rep', 'MEMBER'],
    ['bowner', 11, 'B Owner', 'admin', 'OWNER'],
    ['badmin', 12, 'B Admin', 'admin', 'ADMIN'],
    ['bmanager', 13, 'B Manager', 'rep', 'MANAGER'],
    ['bmember', 14, 'B Member', 'rep', 'MEMBER'],
  ]
  const repIds = {}
  for (const [key, n, name, legacy, orgRole] of people) {
    const org = key.startsWith('b') ? ORG_B : ORG_A
    const rid = id(org === ORG_A ? '0a' : '0b', n)
    await user(`${key}.stg@${key.startsWith('b') ? 'org-b' : 'org-a'}.test`, name, rid, { banned: key === 'suspended' })
    await db.query(
      `insert into organizations (id, name, plan, timezone, working_days, holidays, settings)
       values ($1,$2,'active','UTC',array[1,2,3,4,5],'[]','{}') on conflict (id) do nothing`,
      [org, key.startsWith('b') ? 'Staging Org B' : 'Staging Org A'],
    )
    await db.query(
      `insert into reps (id, name, role, auth_user_id, organization_id, created_at, timezone)
       values ($1,$2,$3,$1,$4,now(),'UTC') on conflict (id) do update set auth_user_id = $1`,
      [rid, name, legacy, org],
    )
    repIds[key] = rid
    await db.query(
      `insert into organization_roles (id, organization_id, person_id, role, granted_by, created_at, updated_at)
       values ($1,$2,$3,$4,$5,now(),now())
       on conflict do nothing`,
      [id('0c', n), org, rid, orgRole, repIds.owner ?? rid],
    )
    await db.query(
      `insert into voice_profiles (id, rep_id, organization_id, style_card, sample_source, calibrated_at, profile_id)
       values ($1,$2,$3,'{}','quiz',now(),null) on conflict (rep_id) do nothing`,
      [id('0c', 100 + n), rid, org],
    )
  }
  await db.query(`update organization_roles set granted_by = $1 where organization_id = $2`, [repIds.owner, ORG_A])
  await db.query(`update organization_roles set granted_by = $1 where organization_id = $2`, [repIds.bowner, ORG_B])

  // Role capabilities, mirroring the canonical seed, so each role can actually
  // act. Teams give the manager operational authority (isManager).
  const CAPS = {
    OWNER: ['MANAGE_TEAM_MEMBERS', 'VIEW_TEAM_WORK', 'ASSIGN_TEAM_WORK', 'MANAGE_TEAM_TARGETS', 'VIEW_TEAM_ANALYTICS', 'MANAGE_REVENUE_IDENTITIES', 'MANAGE_ORG_USERS', 'MANAGE_ORG_SETTINGS', 'ACCESS_REVENUE_INTELLIGENCE', 'ACCESS_RELAY_GROWTH', 'MANAGE_ACCOUNTABILITY_POLICY', 'REVIEW_TEAM_ACCOUNTABILITY', 'APPROVE_REWARDS'],
    ADMIN: ['MANAGE_TEAM_MEMBERS', 'VIEW_TEAM_WORK', 'ASSIGN_TEAM_WORK', 'MANAGE_TEAM_TARGETS', 'VIEW_TEAM_ANALYTICS', 'MANAGE_REVENUE_IDENTITIES', 'MANAGE_ORG_USERS', 'ACCESS_REVENUE_INTELLIGENCE', 'ACCESS_RELAY_GROWTH', 'MANAGE_ACCOUNTABILITY_POLICY', 'REVIEW_TEAM_ACCOUNTABILITY', 'APPROVE_REWARDS'],
    MANAGER: ['VIEW_TEAM_WORK', 'ASSIGN_TEAM_WORK', 'VIEW_TEAM_ANALYTICS', 'MANAGE_TEAM_TARGETS', 'REVIEW_TEAM_ACCOUNTABILITY'],
    MEMBER: ['VIEW_OWN_WORK', 'EXECUTE_OWN_WORK'],
  }
  for (const org of [ORG_A, ORG_B]) {
    for (const [role, caps] of Object.entries(CAPS)) {
      for (const capability of caps) {
        await db.query(
          `insert into capabilities (organization_id, role, capability, granted) values ($1,$2,$3,true)
           on conflict do nothing`,
          [org, role, capability],
        )
      }
    }
    const teamId = id(org === ORG_A ? '0f' : '10', 21)
    await db.query(
      `insert into teams (id, organization_id, name, description) values ($1,$2,'BD','Business Development team')
       on conflict (id) do nothing`,
      [teamId, org],
    )
    await db.query(
      `insert into team_memberships (team_id, person_id, membership_role, active) values ($1,$2,'MANAGER',true),($1,$3,'MEMBER',true)
       on conflict do nothing`,
      [teamId, org === ORG_A ? repIds.manager : repIds.bmanager, org === ORG_A ? repIds.member : repIds.bmember],
    )
  }

  // Profiles + identities. Shared LinkedIn lane: manager primary, member backup.
  const pLinked = id('0d', 1)
  const pUpwork = id('0d', 2)
  const pSolo = id('0d', 3)
  const iLinked = id('0e', 1)
  const iUpwork = id('0e', 2)
  const iSolo = id('0e', 3)
  for (const [pid, plat, label, rep] of [
    [pLinked, 'linkedin', 'A LinkedIn', repIds.manager],
    [pUpwork, 'upwork', 'A Upwork', repIds.member],
  ]) {
    await db.query(
      `insert into profiles (id, rep_id, platform, label, organization_id, person_id, display_name, readiness)
       values ($1,$2,$3,$4,$5,$1,'V15 profile','ready') on conflict (id) do nothing`,
      [pid, rep, plat, label, ORG_A],
    )
  }
  await db.query(
    `insert into profiles (id, rep_id, platform, label, organization_id, person_id, display_name, readiness)
     values ($1,$2,'linkedin','A Solo LinkedIn',$3,$1,'Solo profile','ready') on conflict (id) do nothing`,
    [pSolo, repIds.manager, ORG_A],
  )
  await db.query(
    `insert into revenue_identities (id, organization_id, slug, identity_name, channel, profile_id, status, created_at, updated_at)
     values ($1,$5,'a-linkedin','A LinkedIn','linkedin',$2,'active',now(),now()),
            ($3,$5,'a-upwork','A Upwork','upwork',$4,'active',now(),now()),
            ($6,$5,'a-solo','A Solo LinkedIn','linkedin',$7,'active',now(),now())
     on conflict (id) do nothing`,
    [iLinked, pLinked, iUpwork, pUpwork, ORG_A, iSolo, pSolo],
  )
  await db.query(
    `insert into identity_assignments (organization_id, revenue_identity_id, rep_id, assigned_by, created_at)
     values ($1,$2,$3,$4,now()), ($1,$5,$6,$4,now()) on conflict do nothing`,
    [ORG_A, iLinked, repIds.manager, repIds.admin, iUpwork, repIds.manager],
  )
  await db.query(
    `insert into profile_coverage (organization_id, profile_id, rep_id, role, priority, active, created_by, created_at, updated_at)
     values ($1,$2,$3,'PRIMARY',1,true,$4,now(),now()),
            ($1,$2,$5,'BACKUP',2,true,$4,now(),now()),
            ($1,$6,$7,'PRIMARY',1,true,$4,now(),now())
     on conflict do nothing`,
    [ORG_A, pLinked, repIds.manager, repIds.admin, repIds.member, pUpwork, repIds.member],
  )
  await db.query(
    `insert into coverage_assignments (id, organization_id, profile_id, primary_rep_id, covering_rep_id, effective_from,
                                        effective_until, reason, status, approved_by, created_by, created_at, updated_at)
     values ($1,$2,$3,$4,$5,(now() at time zone 'utc')::date - 1,null,'V15 coverage','ACTIVE',$6,$6,now(),now())
     on conflict do nothing`,
    [id('0d', 9), ORG_A, pUpwork, repIds.member, repIds.manager, repIds.admin],
  )

  // Plan lanes + allocations (easy-apply / direct-apply / proposal targets).
  const planLinked = id('0f', 1)
  const planEasy = id('0f', 2)
  const planUpwork = id('0f', 3)
  await db.query(
    `insert into daily_target_plans (id, organization_id, revenue_identity_id, activity_type, target_count, targetable, active, effective_from, created_at, updated_at)
     values ($1,$5,$2,'connection_request',20,true,true,(now() at time zone 'utc')::date - 1,now(),now()),
            ($6,$5,$2,'easy_apply',15,true,true,(now() at time zone 'utc')::date - 1,now(),now()),
            ($3,$5,$4,'proposal',8,true,true,(now() at time zone 'utc')::date - 1,now(),now())
     on conflict (id) do nothing`,
    [planLinked, iLinked, planUpwork, iUpwork, ORG_A, planEasy],
  )
  await db.query(
    `insert into daily_plan_allocations (id, organization_id, plan_id, rep_id, target_count, active, created_by, created_at, updated_at)
     values ($1,$5,$2,$3,6,true,$4,now(),now()),
            ($6,$5,$2,$7,4,true,$4,now(),now()),
            ($8,$5,$9,$7,8,true,$4,now(),now())
     on conflict (id) do nothing`,
    [id('0f', 11), planLinked, repIds.member, repIds.admin, ORG_A, id('0f', 12), repIds.manager, id('0f', 13), planUpwork],
  )

  // Conversation/regression records.
  const hoursAgo = (h) => new Date(Date.now() - h * 3600_000).toISOString()
  const mkLead = async (n, { owner, identity, profile, company, inbound, outbound }) => {
    const lid = id('1a', n)
    await db.query(
      `insert into leads (id, organization_id, owner_rep_id, revenue_identity_id, sender_profile_id, company, contact_name,
                          contact_title, status, source, direction, archived, is_test, score, verdict,
                          connection_accepted_at, created_at)
       values ($1,$2,$3,$4,$5,$6,$7,'Founder','contacted','linkedin','inbound',false,true,11,'send',now(),now())
       on conflict (id) do nothing`,
      [lid, ORG_A, owner, identity, profile, company, 'Contact ' + n],
    )
    if (outbound) {
      await db.query(
        `insert into messages (id, organization_id, lead_id, rep_id, sender_profile_id, revenue_identity_id, type, direction, sent_text, sent_at, created_at)
         values ($1,$2,$3,$4,$5,$6,'dm','outbound',$7,$8,now()) on conflict (id) do nothing`,
        [id('1b', n), ORG_A, lid, owner, profile, identity, 'Hello from Relay', outbound],
      )
    }
    if (inbound) {
      await db.query(
        `insert into messages (id, organization_id, lead_id, rep_id, sender_profile_id, revenue_identity_id, type, direction, sent_text, thread_status, sent_at, created_at)
         values ($1,$2,$3,$4,$5,$6,'reply','inbound',$7,'VERIFIED',$8,now()) on conflict (id) do nothing`,
        [id('1b', n + 100), ORG_A, lid, owner, profile, identity, 'Thanks, tell me more.', inbound],
      )
    }
    await db.query(
      `insert into conversation_states (organization_id, lead_id, stage, last_sent_at, last_reply_at, next_followup_at, memory, created_at, updated_at)
       values ($1,$2,'replied',$3,$4,now() + interval '2 days','{}',now(),now()) on conflict (lead_id) do nothing`,
      [ORG_A, lid, outbound, inbound],
    )
    return lid
  }
  await mkLead(1, { owner: repIds.member, identity: iLinked, profile: pLinked, company: 'Member Client', inbound: hoursAgo(5), outbound: hoursAgo(9) })
  await mkLead(2, { owner: repIds.manager, identity: iLinked, profile: pLinked, company: 'Manager Client', inbound: hoursAgo(6), outbound: hoursAgo(12) })
  await mkLead(3, { owner: repIds.member, identity: iLinked, profile: pLinked, company: 'Waiting Client', inbound: null, outbound: hoursAgo(2) })

  // One open task so the rep surface has work on first login.
  await db.query(
    `insert into assigned_tasks (id, organization_id, assignee_rep_id, created_by_rep_id, kind, title, description,
                                 priority, due_at, status, created_at, updated_at)
     values ($1,$2,$3,$4,'CUSTOM','V15 intro task','Record a completion during the acceptance run.',
             'NORMAL', now() + interval '1 day','OPEN',now(),now()) on conflict (id) do nothing`,
    [id('1c', 1), ORG_A, repIds.member, repIds.admin],
  )

  const counts = await db.query(`
    select (select count(*) from organizations where id in ($1,$2))::int as orgs,
           (select count(*) from reps where organization_id in ($1,$2))::int as reps,
           (select count(*) from profiles where organization_id in ($1,$2))::int as profiles,
           (select count(*) from revenue_identities where organization_id in ($1,$2))::int as identities,
           (select count(*) from assigned_tasks where organization_id in ($1,$2))::int as tasks,
           (select count(*) from neon_auth.account where "userId"::text like '0a%' or "userId"::text like '0b%')::int as accounts`,
    [ORG_A, ORG_B],
  )
  console.log('[v15-fixtures] ready', counts.rows[0])
  await db.end()
}

await main()
