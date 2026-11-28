/**
 * Provision a real, authenticated staging workspace for browser acceptance.
 *
 * Creates (idempotently):
 *   - a Better Auth user (neon_auth) you can sign in as,
 *   - an organization,
 *   - a reps row linked to that auth user,
 *   - an OWNER organization_role.
 *
 *   RELAY_STAGING_DATABASE_URL=postgres://mac@127.0.0.1:5439/relay_staging_local \
 *     npx tsx scripts/qa/staging-workspace.ts --email hr@example.com --name "HR User" --org "Acme People"
 *
 * Refuses any non-local target.
 */
import { config } from 'dotenv'
config({ path: '.env.local' })

// Pin the database BEFORE importing server modules, so every pool binds here.
process.env.SERVICE_DATABASE_URL = process.env.RELAY_STAGING_DATABASE_URL ?? ''
process.env.DATABASE_URL = process.env.RELAY_STAGING_DATABASE_URL ?? ''
process.env.RELAY_DB_PROVIDER = 'postgres'
process.env.DATABASE_SSL = 'false'

function flag(name: string, fallback = ''): string {
  const i = process.argv.indexOf(`--${name}`)
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback
}

async function main() {
  const raw = process.env.RELAY_STAGING_DATABASE_URL ?? ''
  if (!raw || /aivencloud|relay_prod|production/i.test(raw) || !/127\.0\.0\.1|localhost/.test(raw)) {
    throw new Error('RELAY_STAGING_DATABASE_URL must point at a local disposable database')
  }

  const email = flag('email')
  const name = flag('name', email.split('@')[0])
  const orgName = flag('org', `${name} Org`)
  const existingOrgId = flag('org-id')
  const password = flag('password', 'scout-dev-password')
  if (!email.includes('@')) throw new Error('--email is required')

  const { getBetterAuthInstance } = await import('@/lib/auth/better-auth')
  const { serviceDbClient } = await import('@/lib/db/client')

  let userId: string
  try {
    const session = await getBetterAuthInstance().api.signInEmail({ body: { email, password } })
    if (!session?.user) throw new Error('no session')
    userId = session.user.id
  } catch {
    const res = (await getBetterAuthInstance().api.signUpEmail({ body: { email, password, name } })) as {
      user?: { id?: string } | null
    } | null
    if (!res?.user?.id) throw new Error('could not create the auth user')
    userId = res.user.id
  }

  const db = serviceDbClient()

  let orgId = existingOrgId
  if (!orgId) {
    const { data: org } = await db
      .from('organizations')
      .insert({ name: orgName, plan: 'trial' })
      .select('id')
      .single()
    if (!org?.id) throw new Error('could not create the organization')
    orgId = org.id
  }

  const { data: rep } = await db
    .from('reps')
    .insert({ name, role: 'admin', organization_id: orgId, auth_user_id: userId })
    .select('id')
    .single()
  if (!rep?.id) throw new Error('could not create the rep')

  await db.from('organization_roles').insert({
    organization_id: orgId,
    person_id: rep.id,
    role: 'OWNER',
  })

  // Relay's style quiz is a prerequisite for Content Identity onboarding.
  await db.from('voice_profiles').insert({
    rep_id: rep.id,
    organization_id: orgId,
    style_card: '{}',
    sample_source: 'quiz',
    calibrated_at: new Date().toISOString(),
  })

  console.log(JSON.stringify({ email, password, userId, organizationId: orgId, repId: rep.id }, null, 1))
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
