/**
 * V10-B — every execution workflow is reachable from a real UI surface.
 *
 * Structural contracts (source scans, house style) plus the pure dossier
 * status transition. These assert wiring, not rendering: the surfaces must
 * call the canonical endpoints with canonical ids.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { resolveDossierStatus } from '@/app/api/opportunities/[id]/status/service'

const ROOT = process.cwd()
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

describe('DOSSIER_DETAIL_WORKFLOWS', () => {
  it('renders assign with an assignee picker (proposal-context needs a sender profile, so it is not offered pre-conversion)', () => {
    const source = read('src/components/opportunities/dossier-workflows.tsx')
    expect(source).toMatch(/<WorkflowActions/)
    expect(source).toMatch(/only=\{\['assign'\]\}/)
    expect(source).not.toMatch(/proposal-context/)
    expect(source).toMatch(/assigneeRepId=\{assigneeRepId\}/)
    expect(source).toMatch(/<select/)
  })

  it('the opportunity page mounts the dossier workflows', () => {
    const page = read('src/app/(app)/opportunities/[id]/page.tsx')
    expect(page).toMatch(/<DossierWorkflows/)
    expect(page).not.toMatch(/only=\{\['proposal-context'\]\}/)
  })

  it('wires the status control to the new route', () => {
    const source = read('src/components/opportunities/dossier-workflows.tsx')
    expect(source).toMatch(/\/api\/opportunities\/\$\{dossierId\}\/status/)
    expect(source).toMatch(/'QUALIFIED'/)
    expect(source).toMatch(/'ARCHIVED'/)
  })
})

describe('DOSSIER_STATUS_ROUTE', () => {
  it('only sets QUALIFIED or ARCHIVED through the service', () => {
    const service = read('src/app/api/opportunities/[id]/status/service.ts')
    expect(service).toMatch(/'QUALIFIED', 'ARCHIVED'/)
    expect(service).toMatch(/resolveDossierStatus/)
    expect(read('src/app/api/opportunities/[id]/status/route.ts')).toMatch(/setDossierStatus/)
  })

  it('is deterministic and idempotent, and never touches CONVERTED', () => {
    expect(resolveDossierStatus('OPEN', 'QUALIFIED')).toEqual({ status: 'QUALIFIED', changed: true })
    expect(resolveDossierStatus('OPEN', 'ARCHIVED')).toEqual({ status: 'ARCHIVED', changed: true })
    expect(resolveDossierStatus('QUALIFIED', 'QUALIFIED')).toEqual({ status: 'QUALIFIED', changed: false })
    expect(resolveDossierStatus('ARCHIVED', 'QUALIFIED')).toEqual({ status: 'QUALIFIED', changed: true })
    expect(resolveDossierStatus('CONVERTED', 'QUALIFIED')).toMatchObject({
      status: 'CONVERTED',
      changed: false,
      reason: 'converted',
    })
    expect(resolveDossierStatus('OPEN', 'OPEN')).toMatchObject({ status: 'OPEN', changed: false, reason: 'invalid' })
    expect(resolveDossierStatus('OPEN', 'CONVERTED')).toMatchObject({ status: 'OPEN', changed: false, reason: 'invalid' })
  })
})

describe('DOSSIER_CARD_CONVERT_RESPONSE', () => {
  it('reads the canonical lead id and surfaces the lead link', () => {
    const source = read('src/components/opportunities/dossier-card.tsx')
    expect(source).toMatch(/payload\.lead\?\.id/)
    expect(source).toMatch(/payload\.converted_lead_id/)
    expect(source).toMatch(/Open lead/)
    expect(source).toMatch(/href=\{`\/leads\/\$\{leadId\}`\}/)
  })
})

describe('LEAD_WORKSPACE_LIFECYCLE', () => {
  it('marks won/lost, renders handoff/proposal workflows and reassigns owner', () => {
    const source = read('src/components/leads/lead-lifecycle-actions.tsx')
    expect(source).toMatch(/\/api\/leads\/\$\{leadId\}\/outcome/)
    expect(source).toMatch(/\/api\/leads\/\$\{leadId\}\/owner/)
    expect(source).toMatch(/only=\{\['handoff', 'proposal-context'\]\}/)
    expect(source).toMatch(/dossierKind="lead"/)
    expect(source).toMatch(/Mark won/)
    expect(source).toMatch(/Mark lost/)
  })

  it('the lead page mounts the lifecycle actions', () => {
    expect(read('src/app/(app)/leads/[id]/page.tsx')).toMatch(/<LeadLifecycleActions/)
  })
})

describe('COACHING_SURFACE', () => {
  it('a manager can open the coaching workflow from the rep workspace', () => {
    const page = read('src/app/(app)/team/[repId]/page.tsx')
    expect(page).toMatch(/<RepHeaderActions/)
    // Employee 360 extracts its header actions; the workflow lives there.
    const actions = read('src/components/team/rep-360-header-actions.tsx')
    expect(actions).toMatch(/<WorkflowActions/)
    expect(actions).toMatch(/repId=\{repId\}/)
    expect(actions).toMatch(/only=\{\['coaching'\]\}/)
  })
})

describe('STUDIO_BRIEF_SURFACE', () => {
  it('lists content opportunities and posts problemIds', () => {
    const source = read('src/components/execution/studio-brief-panel.tsx')
    expect(source).toMatch(/problemIds=\{problems\.map/)
    expect(source).toMatch(/only=\{\['studio-brief'\]\}/)
    expect(read('src/app/(app)/content/page.tsx')).toMatch(/<StudioBriefPanel/)
  })
})

describe('TODAY_PRIMARY_ACTIONS', () => {
  it('adds an inline primary action per row using the deep link', () => {
    const source = read('src/components/v4/v4-rep-home.tsx')
    expect(source).toMatch(/router\.push\(link\.href\)/)
    expect(source).toMatch(/primaryActionLabel/)
    expect(source).toMatch(/repTaskDeepLink/)
  })
})

describe('NEXT_ACTION_SURFACE', () => {
  it('mounts the read-only next-action endpoint on the dashboard', () => {
    const banner = read('src/components/execution/next-action-banner.tsx')
    expect(banner).toMatch(/\/api\/relay\/next-action/)
    expect(banner).toMatch(/action\.leadId/)
    expect(read('src/app/(app)/dashboard/page.tsx')).toMatch(/<NextActionBanner/)
  })
})

describe('UPWORK_APPLICATION_UNIQUE_INDEX', () => {
  it('adds the canonical named unique index', () => {
    const migration = read('supabase/migrations/20261211010000_v10_upwork_application_unique.sql')
    expect(migration).toMatch(/create unique index if not exists ua_one_per_job_idx on upwork_applications \(job_id\)/i)
  })
})
