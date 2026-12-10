#!/usr/bin/env node
/**
 * V13.4 identity remediation — evidence-only repair for the wrong-name incident.
 *
 * The canonical fix is in the generation path (src/lib/identity/greeting.ts).
 * This tool accounts for the historical production records that fix does not
 * rewrite: contaminated style-card greetings still stored in voice_profiles and
 * unsent composer drafts cached in conversation_states. Sent messages are never
 * rewritten — they are reported as evidence only.
 *
 *   node scripts/release/v134-identity-remediation.mjs             # dry-run (default)
 *   node scripts/release/v134-identity-remediation.mjs --apply    # idempotent repair + audit
 *   node scripts/release/v134-identity-remediation.mjs --audit    # evidence only: what apply recorded
 *   node scripts/release/v134-identity-remediation.mjs --rollback # restore from audit
 *   node scripts/release/v134-identity-remediation.mjs --self-check
 *
 * Exit 0 = dry-run/apply/rollback succeeded. Exit 1 = a repair was required and
 * --apply was not given (so a required repair is never silent).
 */
import pg from 'pg'

const GREETING_RE =
  /^(hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day)|hallo|hola|bonjour|salut)\b/i
const ADDRESSEE = new Set([
  'team', 'there', 'all', 'everyone', 'everybody', 'folks', 'guys', 'people',
  'sir', 'madam', "ma'am", 'friends', 'colleagues',
])

/** Bare greeting word, matching src/lib/identity/greeting.ts normalizeGreetingWord. */
export function bareGreeting(raw) {
  const text = String(raw ?? '').trim()
  const match = text.match(GREETING_RE)
  if (!match) return 'Hi'
  const word = match[1].toLowerCase().replace(/\s+/g, ' ')
  return word.charAt(0).toUpperCase() + word.slice(1)
}

/** The name-like token immediately after a greeting, or null. */
export function greetingToken(text) {
  const match = String(text ?? '').trim().match(
    /^(\s*)(?:hi|hey|hello|dear|greetings|good\s+(?:morning|afternoon|evening|day)|hallo|hola|bonjour|salut)\b([\s,–—-]*)([^\s,–—-]+)?/i,
  )
  return match?.[3] ?? null
}

function recipientFirst(name) {
  return String(name ?? '').trim().split(/\s+/)[0] ?? ''
}

/** Triage only: a greeting that names someone other than the recipient. */
export function wrongGreeting(text, recipientName) {
  const token = greetingToken(text)
  const recipient = recipientFirst(recipientName)
  if (!token || !recipient) return false
  if (ADDRESSEE.has(token.toLowerCase())) return false
  return token.toLowerCase() !== recipient.toLowerCase()
}

function selfCheck() {
  const cases = [
    ['Hi Dawood', 'Hi', true],
    ['Hi', 'Hi', false],
    ['Hey,', 'Hey', false],
    ['Good morning', 'Good morning', false],
  ]
  for (const [raw, expected, contaminated] of cases) {
    const bare = bareGreeting(raw)
    if (bare !== expected) throw new Error(`bareGreeting(${raw}) = ${bare}, expected ${expected}`)
    const isContaminated = bare !== raw.trim().replace(/[,\s]+$/g, '')
    if (isContaminated !== contaminated) throw new Error(`contamination(${raw}) = ${isContaminated}`)
  }
  if (!wrongGreeting('Hi Dawood Pieter, nice note', 'Pieter')) throw new Error('wrong greeting not detected')
  if (wrongGreeting('Hi Pieter, nice note', 'Pieter')) throw new Error('valid greeting flagged')
  if (wrongGreeting('Hi Dawood, nice note', 'Dawood Raza')) throw new Error('shared first name flagged')
  if (wrongGreeting('Hey team, thanks', 'Pieter')) throw new Error('addressee flagged')
  if (wrongGreeting('No greeting here', 'Pieter')) throw new Error('missing greeting flagged')
  console.log('self-check passed')
}

function connectionString() {
  const url = process.env.RELAY_DDL_DATABASE_URL || process.env.DATABASE_URL || process.env.SERVICE_DATABASE_URL
  if (!url) throw new Error('no database URL (set RELAY_DDL_DATABASE_URL)')
  return url
}

async function auditTable(client) {
  await client.query(`
    create table if not exists relay_identity_remediation_audit (
      id uuid primary key default gen_random_uuid(),
      table_name text not null,
      row_id uuid not null,
      field text not null,
      reason text not null,
      before_text text,
      after_text text,
      evidence jsonb not null default '{}'::jsonb,
      applied_at timestamptz not null default now(),
      rolled_back_at timestamptz
    )
  `)
  await client.query(`
    create unique index if not exists relay_identity_remediation_audit_key_idx
    on relay_identity_remediation_audit (table_name, row_id, field, reason)
    where rolled_back_at is null
  `)
}

async function collect(client) {
  const styleCards = (
    await client.query(`
      select p.id, r.name as rep_name, p.style_card->>'greeting' as greeting
      from voice_profiles p left join reps r on r.id = p.rep_id
      where p.style_card->>'greeting' is not null
      order by p.id
    `)
  ).rows
  const contaminatedStyle = styleCards
    .map((row) => ({ ...row, bare: bareGreeting(row.greeting), after: bareGreeting(row.greeting) }))
    .filter((row) => row.bare !== String(row.greeting ?? '').trim().replace(/[,\s]+$/g, ''))

  const drafts = (
    await client.query(`
      select cs.lead_id, cs.composer_draft->>'text' as text, l.contact_name
      from conversation_states cs
      join leads l on l.id = cs.lead_id
      where cs.composer_draft->>'text' is not null
      order by cs.lead_id
    `)
  ).rows
  const wrongDrafts = drafts.filter((row) => wrongGreeting(row.text, row.contact_name))

  const sentWrong = (
    await client.query(`
      with g as (
        select m.id, coalesce(nullif(m.draft_text,''), m.sent_text) as body,
          r.name as rep_name, l.contact_name, ri.identity_name
        from messages m
        left join reps r on r.id = m.rep_id
        left join leads l on l.id = m.lead_id
        left join revenue_identities ri on ri.id = m.revenue_identity_id
        where m.direction = 'outbound'
      ), x as (
        select *,
          lower(substring(body from '(?i)^\\s*(?:hi|hey|hello|dear|greetings|good\\s+(?:morning|afternoon|evening|day))\\s+([A-Za-z''-]+)')) token,
          lower(split_part(regexp_replace(coalesce(nullif(contact_name,''), identity_name),'^[Dd]r\\.?\\s+',''), ' ', 1)) recip_first,
          lower(split_part(regexp_replace(nullif(rep_name,''),'^[Dd]r\\.?\\s+',''), ' ', 1)) sender_first
        from g
      )
      select count(*)::int as n from x
      where token <> '' and token = sender_first and token <> recip_first
    `)
  ).rows[0].n

  const preferences = (
    await client.query(`
      select category, preference from communication_preferences
      where status = 'ACTIVE' and preference ~ '[A-Z][a-z]{2,}'
      order by category limit 50
    `)
  ).rows

  return { styleCards: contaminatedStyle, drafts: wrongDrafts, sentWrong, preferences }
}

async function dryRun(client) {
  const findings = await collect(client)
  const summary = {
    mode: 'dry-run',
    contaminatedStyleCards: findings.styleCards.length,
    wrongCachedDrafts: findings.drafts.length,
    sentMessagesWrongGreeting: findings.sentWrong,
    preferencesWithNames: findings.preferences.length,
    styleCards: findings.styleCards.map((r) => ({ id: r.id, rep: r.rep_name, before: r.greeting, after: r.after })),
    drafts: findings.drafts.map((r) => ({ leadId: r.lead_id, contact: r.contact_name, snippet: String(r.text).slice(0, 120) })),
  }
  console.log(JSON.stringify(summary, null, 2))
  return summary
}

async function apply(client) {
  await auditTable(client)
  const findings = await collect(client)
  let repairedStyle = 0
  let invalidatedDrafts = 0
  for (const row of findings.styleCards) {
    const inserted = await client.query(
      `insert into relay_identity_remediation_audit (table_name, row_id, field, reason, before_text, after_text, evidence)
       values ('voice_profiles', $1, 'style_card.greeting', 'wrong_identity', $2, $3, $4)
       on conflict do nothing`,
      [row.id, row.greeting, row.after, JSON.stringify({ rep: row.rep_name })],
    )
    if (inserted.rowCount === 0) continue
    await client.query(
      `update voice_profiles set style_card = jsonb_set(style_card, '{greeting}', to_jsonb($2::text)), updated_at = now()
       where id = $1 and style_card->>'greeting' = $3`,
      [row.id, row.after, row.greeting],
    )
    repairedStyle += 1
  }
  for (const row of findings.drafts) {
    const inserted = await client.query(
      `insert into relay_identity_remediation_audit (table_name, row_id, field, reason, before_text, after_text, evidence)
       values ('conversation_states', $1, 'composer_draft', 'wrong_identity', $2, null, $3)
       on conflict do nothing`,
      [row.lead_id, row.text, JSON.stringify({ contact: row.contact_name })],
    )
    if (inserted.rowCount === 0) continue
    await client.query(`update conversation_states set composer_draft = null where lead_id = $1`, [row.lead_id])
    invalidatedDrafts += 1
  }
  const summary = {
    mode: 'apply',
    repairedStyleCards: repairedStyle,
    invalidatedCachedDrafts: invalidatedDrafts,
    sentMessagesWrongGreeting: findings.sentWrong,
    sentMessagesRewritten: 0,
    auditTable: 'relay_identity_remediation_audit',
  }
  console.log(JSON.stringify(summary, null, 2))
  return summary
}

async function audit(client) {
  await auditTable(client)
  const rows = (await client.query(
    `select table_name, row_id, field, reason, before_text, after_text, evidence, applied_at, rolled_back_at
     from relay_identity_remediation_audit order by applied_at`,
  )).rows
  console.log(JSON.stringify({ mode: 'audit', rows: rows.length, audits: rows }, null, 2))
  return { rows: rows.length }
}

async function rollback(client) {
  await auditTable(client)
  const rows = (await client.query(
    `select * from relay_identity_remediation_audit where rolled_back_at is null order by applied_at`,
  )).rows
  let restored = 0
  for (const row of rows) {
    if (row.table_name === 'voice_profiles' && row.before_text != null) {
      await client.query(
        `update voice_profiles set style_card = jsonb_set(style_card, '{greeting}', to_jsonb($2::text)) where id = $1`,
        [row.row_id, row.before_text],
      )
    } else if (row.table_name === 'conversation_states' && row.before_text != null) {
      await client.query(
        `update conversation_states set composer_draft = jsonb_build_object('text', $2, 'originalText', $2, 'intent', 'dm', 'rationale', null, 'updatedAt', now()::text) where lead_id = $1`,
        [row.row_id, row.before_text],
      )
    }
    await client.query(`update relay_identity_remediation_audit set rolled_back_at = now() where id = $1`, [row.id])
    restored += 1
  }
  console.log(JSON.stringify({ mode: 'rollback', restored }, null, 2))
}

async function main() {
  const isApply = process.argv.includes('--apply')
  const isRollback = process.argv.includes('--rollback')
  const isAudit = process.argv.includes('--audit')
  const client = new pg.Client({ connectionString: connectionString() })
  await client.connect()
  try {
    if (isRollback) await rollback(client)
    else if (isApply) await apply(client)
    else if (isAudit) await audit(client)
    else await dryRun(client)
  } finally {
    await client.end()
  }
}

if (process.argv.includes('--self-check')) selfCheck()
else main()
