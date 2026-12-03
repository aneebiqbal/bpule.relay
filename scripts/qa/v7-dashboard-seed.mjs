#!/usr/bin/env node
/**
 * Disposable V7.1 dashboard seed — profiles, seats, plans, allocations,
 * ~30 days of accountability, and recent action_events.
 *
 *   node scripts/qa/v7-dashboard-seed.mjs
 *
 * Environment:
 *   Prefers `.env.local` over `.env.test` so the seed targets the same DB as `next dev`.
 *   SERVICE_DATABASE_URL or DATABASE_URL
 *   RELAY_V7_SEED_ORG_ID — optional org uuid (default: first organization)
 *
 * Never point at production. Seeded rows are marked via slug / idempotency keys.
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import pg from 'pg'
import { config } from 'dotenv'

const dirname = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(dirname, '../..')
config({ path: path.join(root, '.env.test') })
config({ path: path.join(root, '.env.local'), override: true })

const RAW_URL = process.env.SERVICE_DATABASE_URL ?? process.env.DATABASE_URL
const SEED_MARKER = 'v7-dashboard-seed'
const SEED_ACTIVITY = 'connection_request'
const WINDOW_DAYS = 30
const SEED_REP_COUNT = 6
const PLAN_TARGET = 20
const PERSONAL_TARGET = 4

if (!RAW_URL) {
  console.error('SERVICE_DATABASE_URL or DATABASE_URL is required (.env.test / .env.local).')
  process.exit(1)
}
if (/aivencloud|relay_prod/i.test(RAW_URL)) {
  console.error(`Refusing production-like database target: ${redactUrl(RAW_URL)}`)
  process.exit(2)
}

function redactUrl(raw) {
  try {
    const u = new URL(raw)
    if (u.password) u.password = '***'
    if (u.username) u.username = '***'
    return u.toString()
  } catch {
    return '<unparsable>'
  }
}

function weekdayOfDate(date) {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

function isWorkingDay(date, workingDays, holidays) {
  if (Array.isArray(holidays) && holidays.includes(date)) return false
  const days = Array.isArray(workingDays) && workingDays.length > 0 ? workingDays : [1, 2, 3, 4, 5]
  return days.includes(weekdayOfDate(date))
}

function businessTodayYmd(timeZone) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone || 'UTC',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date())
}

function addDays(ymd, delta) {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  dt.setUTCDate(dt.getUTCDate() + delta)
  return dt.toISOString().slice(0, 10)
}

function listDays(from, to) {
  const out = []
  let cur = from
  while (cur <= to) {
    out.push(cur)
    cur = addDays(cur, 1)
  }
  return out
}

/** Deterministic completed_count for allocated rep index ri on day offset. */
function seedCompletedCount(ri, dayIndex, working) {
  if (ri >= 5) return 0 // unassigned / no personal target
  if (!working) {
    if (ri === 1 && dayIndex % 9 === 0) return 1
    return 0
  }
  if (dayIndex % 11 === 0) return 0 // missed day for variety
  const base = 2 + (ri % 3)
  const wave = (dayIndex + ri * 3) % 3
  return Math.min(PERSONAL_TARGET + 1, base + wave)
}

function aggregatePeriodDays(days) {
  let tracked = 0
  let requirement = 0
  let assigned = 0
  let unallocated = 0
  let completed = 0
  let workingDays = 0
  let missingDays = 0
  for (const day of days) {
    tracked += day.tracked
    requirement += day.requirement
    assigned += day.assigned
    unallocated += day.unallocated
    completed += day.completed
    if (day.isWorkingDay) workingDays += 1
    if (day.missing) missingDays += 1
  }
  return {
    tracked,
    requirement,
    assigned,
    unallocated,
    completed,
    remaining: Math.max(0, assigned - completed),
    workingDays,
    missingDays,
    dayCount: days.length,
  }
}

const db = new pg.Client({
  connectionString: RAW_URL,
  ssl: process.env.DATABASE_SSL === 'false' ? undefined : undefined,
})

async function main() {
  console.log(`DB target: ${redactUrl(RAW_URL)}`)
  try {
    await db.connect()
  } catch (error) {
    console.error(
      `Could not connect to Postgres (${redactUrl(RAW_URL)}): ${error instanceof Error ? error.message : error}`,
    )
    process.exit(1)
  }

  const orgId = process.env.RELAY_V7_SEED_ORG_ID?.trim()
  const orgRes = orgId
    ? await db.query(
        `select o.id, o.name, o.timezone as org_tz, o.working_days, o.holidays,
                p.timezone as policy_tz, p.working_days as policy_working_days
         from organizations o
         left join organization_operating_policy p on p.organization_id = o.id
         where o.id = $1 limit 1`,
        [orgId],
      )
    : await db.query(
        `select o.id, o.name, o.timezone as org_tz, o.working_days, o.holidays,
                p.timezone as policy_tz, p.working_days as policy_working_days
         from organizations o
         left join organization_operating_policy p on p.organization_id = o.id
         order by o.created_at asc limit 1`,
      )

  const org = orgRes.rows[0]
  if (!org) {
    console.error('No organization found.')
    process.exit(1)
  }

  const tz = org.policy_tz || org.org_tz || 'UTC'
  const workingDays = org.policy_working_days || org.working_days
  const businessToday = businessTodayYmd(tz)
  const windowFrom = addDays(businessToday, -(WINDOW_DAYS - 1))

  const repsRes = await db.query(
    `select r.id, r.name
     from reps r
     left join neon_auth."user" u on u.id = r.auth_user_id
     where r.organization_id = $1
       and coalesce(u.banned, false) = false
     order by r.name asc
     limit 12`,
    [org.id],
  )
  const reps = repsRes.rows
  if (reps.length === 0) {
    console.error(`Organization ${org.id} has no active reps.`)
    process.exit(1)
  }

  const seedReps = reps.slice(0, Math.min(SEED_REP_COUNT, reps.length))
  // Prefer leaving a non-e2e rep without a profile so the Playwright REP account
  // (Madiha) still sees assigned work on /dashboard.
  const preferredUnassigned =
    seedReps.find((r) => /^anas$/i.test(r.name)) ??
    seedReps.find((r) => !/madiha/i.test(r.name) && !/hassan/i.test(r.name)) ??
    seedReps[seedReps.length - 1]
  const unassignedRep = preferredUnassigned ?? null
  const assignedReps = seedReps.filter((r) => r.id !== unassignedRep?.id).slice(0, Math.max(1, SEED_REP_COUNT - 1))

  const channelRes = await db.query(
    `select id from execution_channels
     where slug = 'linkedin' and organization_id is null
     limit 1`,
  )
  const linkedinChannelId = channelRes.rows[0]?.id ?? null

  const infra = await ensureSeedInfrastructure({
    orgId: org.id,
    assignedReps,
    linkedinChannelId,
    windowFrom,
  })

  await deleteScriptOwnedRows({
    orgId: org.id,
    seedReps,
    seedIdentity: infra.identityId,
    seedActivity: SEED_ACTIVITY,
    windowFrom,
    businessToday,
  })

  const windowDays = listDays(windowFrom, businessToday)
  const dailyPopulations = []
  let accountabilityUpserts = 0

  for (let dayIndex = 0; dayIndex < windowDays.length; dayIndex++) {
    const date = windowDays[dayIndex]
    const working = isWorkingDay(date, workingDays, org.holidays)
    let dayCompletedOrg = 0
    let dayAssigned = 0

    for (let ri = 0; ri < assignedReps.length; ri++) {
      const rep = assignedReps[ri]
      const completed = seedCompletedCount(ri, dayIndex, working)
      const personalTarget = PERSONAL_TARGET
      dayAssigned += personalTarget
      dayCompletedOrg += completed

      const status =
        completed >= personalTarget ? 'completed' : completed > 0 ? 'on_track' : working ? 'missed' : 'on_track'

      await db.query(
        `insert into daily_accountability (
           organization_id, rep_id, revenue_identity_id, activity_type,
           target_date, target_count, completed_count, status
         ) values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (rep_id, revenue_identity_id, activity_type, target_date)
         do update set
           completed_count = excluded.completed_count,
           target_count = excluded.target_count,
           status = excluded.status,
           updated_at = now()`,
        [org.id, rep.id, infra.identityId, SEED_ACTIVITY, date, personalTarget, completed, status],
      )
      accountabilityUpserts += 1
    }

    const dayTracked = PLAN_TARGET
    const dayRequirement = PLAN_TARGET
    // If fewer than 5 assigned seats, leftover is unallocated org requirement.
    const unallocated = Math.max(0, dayTracked - dayAssigned)
    dailyPopulations.push({
      date,
      tracked: dayTracked,
      requirement: dayRequirement,
      assigned: dayAssigned,
      unallocated,
      completed: dayCompletedOrg,
      isWorkingDay: working,
      missing: false,
    })
  }

  let actionEventsInserted = 0
  if (await canWriteActionEvents()) {
    await db
      .query(`delete from action_events where organization_id = $1 and idempotency_key like $2`, [
        org.id,
        `${SEED_MARKER}:%`,
      ])
      .catch(() => {})

    const eventDays = listDays(addDays(businessToday, -6), businessToday)
    const types = ['CONNECTION_SENT', 'FOLLOWUP_SENT', 'UPWORK_APPLICATION_SUBMITTED']
    for (let i = 0; i < eventDays.length; i++) {
      const date = eventDays[i]
      const rep = assignedReps[i % assignedReps.length]
      const actionType = types[i % types.length]
      const key = `${SEED_MARKER}:${org.id}:${date}:${actionType}:${i}`
      const noonRes = await db.query(`select (($1::date + time '12:00') at time zone $2) as at`, [date, tz])
      const occurredAt = noonRes.rows[0]?.at ?? new Date(`${date}T12:00:00Z`)
      const channel =
        actionType === 'UPWORK_APPLICATION_SUBMITTED' ? 'upwork' : actionType.includes('FOLLOWUP') ? 'dm' : 'linkedin'
      try {
        await db.query(
          `insert into action_events (
             organization_id, actor_type, actor_id, action_type,
             execution_status, channel, occurred_at, idempotency_key, metadata
           ) values ($1, 'rep', $2, $3, 'sent', $4, $5, $6, $7::jsonb)`,
          [org.id, rep.id, actionType, channel, occurredAt, key, JSON.stringify({ source: SEED_MARKER })],
        )
        actionEventsInserted += 1
      } catch (error) {
        console.warn(`action_events insert skipped: ${error instanceof Error ? error.message : error}`)
        break
      }
    }
  }

  let tasksSeeded = 0
  if (await canWriteAssignedTasks()) {
    await db
      .query(`delete from assigned_tasks where organization_id = $1 and title like $2`, [
        org.id,
        `[${SEED_MARKER}]%`,
      ])
      .catch(() => {})
    const creator = assignedReps[0]
    const overdueAssignee = assignedReps[1] ?? assignedReps[0]
    const openAssignee = assignedReps[2] ?? assignedReps[0]
    const inserts = [
      {
        assignee: overdueAssignee.id,
        title: `[${SEED_MARKER}] Follow up with Acme lead`,
        status: 'OPEN',
        kind: 'FOLLOW_UP',
        dueOffsetDays: -2,
      },
      {
        assignee: openAssignee.id,
        title: `[${SEED_MARKER}] Review LinkedIn draft queue`,
        status: 'OPEN',
        kind: 'REVIEW',
        dueOffsetDays: 1,
      },
      {
        assignee: assignedReps[0].id,
        title: `[${SEED_MARKER}] Closed discovery call notes`,
        status: 'DONE',
        kind: 'CUSTOM',
        dueOffsetDays: -1,
      },
    ]
    for (const row of inserts) {
      try {
        const dueAtRes = await db.query(
          `select (($1::date + time '17:00') at time zone $2) as at`,
          [addDays(businessToday, row.dueOffsetDays), tz],
        )
        await db.query(
          `insert into assigned_tasks (
             organization_id, assignee_rep_id, created_by_rep_id, kind, title, status, due_at,
             completed_at
           ) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            org.id,
            row.assignee,
            creator.id,
            row.kind,
            row.title,
            row.status,
            dueAtRes.rows[0]?.at ?? null,
            row.status === 'DONE' ? new Date() : null,
          ],
        )
        tasksSeeded += 1
      } catch (error) {
        console.warn(`assigned_tasks seed skipped: ${error instanceof Error ? error.message : error}`)
        break
      }
    }
  }

  const sliceTotals = (from, to) =>
    aggregatePeriodDays(dailyPopulations.filter((d) => d.date >= from && d.date <= to))

  const truth = {
    marker: SEED_MARKER,
    disclaimer: 'Disposable QA seed — not production activity.',
    db: redactUrl(RAW_URL),
    orgId: org.id,
    orgName: org.name,
    businessToday,
    timezone: tz,
    seedIdentity: infra.identityId,
    seedActivity: SEED_ACTIVITY,
    seedProfileId: infra.profileId,
    seedPlanId: infra.planId,
    unassignedRep: unassignedRep ? { id: unassignedRep.id, name: unassignedRep.name } : null,
    reps: seedReps.map((r) => ({ id: r.id, name: r.name })),
    assignedReps: assignedReps.map((r) => ({ id: r.id, name: r.name })),
    window: { from: windowFrom, to: businessToday, days: WINDOW_DAYS },
    expected: {
      today: sliceTotals(businessToday, businessToday),
      last_3: sliceTotals(addDays(businessToday, -2), businessToday),
      last_7: sliceTotals(addDays(businessToday, -6), businessToday),
      window_30: sliceTotals(windowFrom, businessToday),
    },
    counts: {
      accountabilityUpserts,
      actionEventsInserted,
      tasksSeeded,
      seedReps: seedReps.length,
      assignedReps: assignedReps.length,
    },
  }

  const outDir = path.join(root, 'artifacts', 'v7-seed')
  fs.mkdirSync(outDir, { recursive: true })
  const truthPath = path.join(outDir, 'truth.json')
  fs.writeFileSync(truthPath, `${JSON.stringify(truth, null, 2)}\n`)

  console.log('── V7 dashboard seed summary ──')
  console.log(`org:        ${org.name} (${org.id})`)
  console.log(`business:   ${businessToday} (${tz})`)
  console.log(`reps:       ${assignedReps.length} assigned / ${seedReps.length} seeded`)
  console.log(`identity:   ${infra.identityId} · activity ${SEED_ACTIVITY}`)
  console.log(`plan:       ${infra.planId} target ${PLAN_TARGET} from ${windowFrom}`)
  console.log(`window:     ${windowFrom} → ${businessToday}`)
  console.log(`rows:       ${accountabilityUpserts} accountability upserts`)
  console.log(`events:     ${actionEventsInserted} · tasks ${tasksSeeded}`)
  console.log(`truth:      ${truthPath}`)
  console.log('expected today:', truth.expected.today)
  console.log('expected last_7:', truth.expected.last_7)

  await db.end()
}

async function ensureSeedInfrastructure({ orgId, assignedReps, linkedinChannelId, windowFrom }) {
  const primary = assignedReps[0]
  const slug = `${SEED_MARKER}-linkedin`

  // Profile owned by primary seed rep
  let profile = (
    await db.query(
      `select id from profiles
       where organization_id = $1 and label = $2
       limit 1`,
      [orgId, `[${SEED_MARKER}] Shared LinkedIn`],
    )
  ).rows[0]

  if (!profile) {
    const inserted = await db.query(
      `insert into profiles (
         organization_id, rep_id, platform, label, display_name, full_name
       ) values ($1, $2, 'linkedin', $3, $4, $4)
       returning id`,
      [orgId, primary.id, `[${SEED_MARKER}] Shared LinkedIn`, 'V7 Seed Profile'],
    )
    profile = inserted.rows[0]
  }

  let identity = (
    await db.query(
      `select id from revenue_identities
       where organization_id = $1 and slug = $2
       limit 1`,
      [orgId, slug],
    )
  ).rows[0]

  if (!identity) {
    const inserted = await db.query(
      `insert into revenue_identities (
         organization_id, slug, identity_name, channel, profile_id, channel_id, status, source_kind
       ) values ($1, $2, $3, 'linkedin', $4, $5, 'active', 'manual')
       returning id`,
      [orgId, slug, 'V7 Seed LinkedIn', profile.id, linkedinChannelId],
    )
    identity = inserted.rows[0]
  } else {
    await db.query(
      `update revenue_identities
       set profile_id = $2, channel_id = coalesce(channel_id, $3), status = 'active', updated_at = now()
       where id = $1`,
      [identity.id, profile.id, linkedinChannelId],
    )
  }

  // Clear prior seed coverage on this profile, then seat every assigned rep.
  await db.query(
    `delete from profile_coverage
     where organization_id = $1 and profile_id = $2`,
    [orgId, profile.id],
  )

  for (let i = 0; i < assignedReps.length; i++) {
    const rep = assignedReps[i]
    const role = i === 0 ? 'PRIMARY' : 'OPERATOR'
    await db.query(
      `insert into profile_coverage (
         organization_id, profile_id, rep_id, role, priority, active, created_by
       ) values ($1, $2, $3, $4, $5, true, $6)
       on conflict do nothing`,
      [orgId, profile.id, rep.id, role, i + 1, primary.id],
    )
    // Fallback if unique conflict shape differs
    const exists = await db.query(
      `select 1 from profile_coverage where profile_id = $1 and rep_id = $2 and active limit 1`,
      [profile.id, rep.id],
    )
    if (exists.rowCount === 0) {
      await db.query(
        `insert into profile_coverage (
           organization_id, profile_id, rep_id, role, priority, active, created_by
         ) values ($1, $2, $3, $4, $5, true, $6)`,
        [orgId, profile.id, rep.id, role, i + 1, primary.id],
      )
    }
  }

  let plan = (
    await db.query(
      `select id from daily_target_plans
       where organization_id = $1
         and revenue_identity_id = $2
         and activity_type = $3
         and active = true
       limit 1`,
      [orgId, identity.id, SEED_ACTIVITY],
    )
  ).rows[0]

  if (!plan) {
    const inserted = await db.query(
      `insert into daily_target_plans (
         organization_id, revenue_identity_id, activity_type,
         target_count, targetable, active, effective_from, created_by
       ) values ($1, $2, $3, $4, true, true, $5::date, $6)
       returning id`,
      [orgId, identity.id, SEED_ACTIVITY, PLAN_TARGET, windowFrom, primary.id],
    )
    plan = inserted.rows[0]
  } else {
    await db.query(
      `update daily_target_plans
       set target_count = $2, targetable = true, effective_from = least(effective_from, $3::date),
           effective_until = null, active = true, updated_at = now()
       where id = $1`,
      [plan.id, PLAN_TARGET, windowFrom],
    )
  }

  await db.query(`delete from daily_plan_allocations where plan_id = $1`, [plan.id])
  for (const rep of assignedReps) {
    await db.query(
      `insert into daily_plan_allocations (
         organization_id, plan_id, rep_id, target_count, active, created_by
       ) values ($1, $2, $3, $4, true, $5)`,
      [orgId, plan.id, rep.id, PERSONAL_TARGET, primary.id],
    )
  }

  // Acknowledge operator/primary seats so Rep My Day is not blocked on access confirmation.
  for (let i = 0; i < assignedReps.length; i++) {
    const rep = assignedReps[i]
    const subject = i === 0 ? 'PRIMARY' : 'OPERATOR'
    await db.query(
      `insert into responsibility_acknowledgements (
         organization_id, profile_id, rep_id, subject, assigned_at, acknowledged_at
       ) values ($1, $2, $3, $4, now(), now())
       on conflict do nothing`,
      [orgId, profile.id, rep.id, subject],
    )
    await db.query(
      `update responsibility_acknowledgements
       set acknowledged_at = coalesce(acknowledged_at, now()), updated_at = now()
       where organization_id = $1 and profile_id = $2 and rep_id = $3 and subject = $4`,
      [orgId, profile.id, rep.id, subject],
    )
  }

  return { profileId: profile.id, identityId: identity.id, planId: plan.id }
}

async function deleteScriptOwnedRows({ orgId, seedReps, seedIdentity, seedActivity, windowFrom, businessToday }) {
  const repIds = seedReps.map((r) => r.id)
  await db.query(
    `delete from daily_accountability
     where organization_id = $1
       and target_date between $2 and $3
       and rep_id = any($4::uuid[])
       and revenue_identity_id = $5
       and activity_type = $6`,
    [orgId, windowFrom, businessToday, repIds, seedIdentity, seedActivity],
  )
}

async function canWriteActionEvents() {
  try {
    const acl = await db.query(`select has_table_privilege(current_user, 'action_events', 'INSERT') as ok`)
    return acl.rows[0]?.ok === true
  } catch {
    return false
  }
}

async function canWriteAssignedTasks() {
  try {
    const acl = await db.query(`select has_table_privilege(current_user, 'assigned_tasks', 'INSERT') as ok`)
    return acl.rows[0]?.ok === true
  } catch {
    return false
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error)
  process.exit(1)
})
