import { readFileSync } from 'node:fs'
import { DashHeader, EmptyNote, Panel } from '@/components/dashboard/kit'
import { V4Panel, V4PanelHeader } from '@/components/v4/primitives'
import { requireProductAdmin } from '@/lib/auth/admin-page'
import { APP_VERSION } from '@/lib/version'
import { SCORING_VERSION } from '@/lib/intelligence-v3/versions'
import { BUYER_INTENT_VERSION } from '@/lib/intelligence-v3/buyer-intent'
import { describeDbProvider } from '@/lib/db/provider'
import { describeAuthProvider } from '@/lib/auth/provider'

export const dynamic = 'force-dynamic'

interface DeployStatus {
  state: string
  sha: string | null
  startedAt: string | null
  finishedAt: string | null
  error: string | null
}

/**
 * The same evidence the public version endpoint exposes, read server-side so an
 * owner can compare the running deployment with the intended source. No secret
 * is included — provider names and versions only.
 */
function readDeployStatus(): DeployStatus {
  const path = process.env.RELAY_DEPLOY_STATUS_PATH ?? '/home/deploy/apps/deploy-status.json'
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8') as string) as Partial<DeployStatus>
    return {
      state: typeof parsed.state === 'string' ? parsed.state : 'idle',
      sha: typeof parsed.sha === 'string' ? parsed.sha : null,
      startedAt: typeof parsed.startedAt === 'string' ? parsed.startedAt : null,
      finishedAt: typeof parsed.finishedAt === 'string' ? parsed.finishedAt : null,
      error: typeof parsed.error === 'string' ? parsed.error : null,
    }
  } catch {
    return { state: 'idle', sha: null, startedAt: null, finishedAt: null, error: null }
  }
}

function format(value: string | null | undefined): string {
  if (!value) return 'Not recorded'
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) return value
  return new Date(parsed).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

const STATE_LABEL: Record<string, string> = {
  idle: 'Idle',
  running: 'Deploying',
  live: 'Live',
  failed: 'Failed',
}

export default async function AdminDeploymentsPage() {
  await requireProductAdmin()
  const status = readDeployStatus()
  const sha = process.env.RELAY_GIT_SHA ?? process.env.GIT_COMMIT_SHA ?? null
  const buildTime = process.env.BUILD_TIME ?? null

  const facts: Array<{ label: string; value: string; hint?: string }> = [
    { label: 'Build SHA', value: sha ?? 'Not recorded', hint: sha ? `short ${sha.slice(0, 7)}` : 'The build carried no git identity.' },
    { label: 'Built at', value: format(buildTime) },
    { label: 'App version', value: APP_VERSION },
    { label: 'Scoring version', value: SCORING_VERSION },
    { label: 'Buyer-intent version', value: BUYER_INTENT_VERSION },
    { label: 'Database', value: describeDbProvider().databaseProvider, hint: 'Which backend this deployment reads and writes.' },
    { label: 'Auth', value: describeAuthProvider().authProvider ?? 'Not recorded' },
    { label: 'Environment', value: process.env.NODE_ENV ?? 'Not recorded' },
  ]

  return (
    <div className="space-y-5">
      <DashHeader
        eyebrow="Admin · Deployment"
        title="Deployment status"
        subtitle="What is actually running: the build identity, the intelligence versions it carries, and the last recorded deploy. No secret is shown."
      />

      <V4Panel>
        <V4PanelHeader
          eyebrow="Current release"
          title={STATE_LABEL[status.state] ?? status.state}
          hint={status.error ? 'The last deploy reported an error.' : 'From the deploy-status file written by the release workflow.'}
        />
        <dl className="mt-3 space-y-2.5">
          <Row label="Deploy SHA" value={status.sha ?? 'Not recorded'} />
          <Row label="Started" value={format(status.startedAt)} />
          <Row label="Finished" value={format(status.finishedAt)} />
          {status.error ? <Row label="Error" value={status.error} /> : null}
        </dl>
        <p className="mt-3 border-t border-line/70 pt-3 text-[12px] text-graphite">
          Release history is not persisted by the deploy workflow; this shows the running build and the last recorded deploy only.
        </p>
      </V4Panel>

      <Panel title="Build identity" subtitle="Compared with the intended source before any release is called verified">
        <dl className="divide-y divide-line/70">
          {facts.map((fact) => (
            <div key={fact.label} className="flex flex-wrap items-baseline justify-between gap-3 py-2.5">
              <dt className="text-[12px] text-stone">{fact.label}</dt>
              <dd className="min-w-0 text-right">
                <span className="text-[13px] text-ink">{fact.value}</span>
                {fact.hint && <span className="ml-2 text-[11px] text-stone">{fact.hint}</span>}
              </dd>
            </div>
          ))}
        </dl>
      </Panel>

      {!sha && <EmptyNote>The running build carried no git identity, so it cannot be compared with a commit.</EmptyNote>}
    </div>
  )
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-3">
      <dt className="text-[12px] text-stone">{label}</dt>
      <dd className="min-w-0 text-right text-[13px] text-ink">{value}</dd>
    </div>
  )
}
