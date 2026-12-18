/**
 * Team knowledge + history contracts.
 *
 * Knowledge edits must write the EXISTING knowledge tables (no parallel model)
 * and record an audit row. The history timeline must read existing audit
 * authorities and never invent values.
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const ROOT = process.cwd()
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

describe('KNOWLEDGE WRITES EXISTING TABLES', () => {
  const source = read('src/app/api/team/profiles/[profileId]/knowledge/route.ts')

  it('edits profile fields through the human-verified path', () => {
    expect(source).toContain('recordHumanEdits')
    const workspace = read('src/components/team/knowledge-workspace.tsx')
    expect(workspace).toContain('/api/profile-intelligence/profiles/')
    expect(workspace).toContain('/api/profiles/')
  })

  it('writes the canonical knowledge tables, not a second model', () => {
    for (const table of ['profile_experience', 'portfolio_projects', 'profile_claims', 'proof_cards']) {
      expect(source).toContain(`'${table}'`)
    }
    expect(source).not.toContain('profile_knowledge_audit')
  })

  it('audits every change with the canonical event_type/detail shape', () => {
    expect(source).toContain('accountability_audit_log')
    expect(source).toContain("event_type: 'profile_knowledge_changed'")
    expect(source).toContain('detail: {')
    expect(source).toContain('actor_id: ctx.repId')
    // The out-of-band columns are not part of the canonical audit insert.
    expect(source).not.toContain('target_table')
    expect(source).not.toContain("action: 'knowledge'")
  })

  it('is org-scoped and capability-gated', () => {
    expect(source).toContain("can(ctx, 'MANAGE_REVENUE_IDENTITIES')")
    expect(source).toContain('.eq(\'organization_id\', ctx.orgId)')
  })
})

describe('HISTORY READS EXISTING AUDIT AUTHORITIES', () => {
  const source = read('src/app/api/team/profiles/[profileId]/history/route.ts')

  it('reads the audit, coverage and acknowledgement authorities', () => {
    expect(source).toContain('accountability_audit_log')
    expect(source).toContain('coverage_events')
    expect(source).toContain('responsibility_acknowledgements')
  })

  it('reads the canonical audit event and carries before/after and actor through', () => {
    expect(source).toContain("event_type', 'profile_knowledge_changed'")
    expect(source).toContain('detail.before')
    expect(source).toContain('detail.after')
    expect(source).toContain('actor:')
  })
})

describe('PEOPLE AND PERFORMANCE WORKSPACES', () => {
  it('the People tab reads the canonical directory and offers direct actions', () => {
    const source = read('src/components/team/team-command-center.tsx')
    expect(source).toContain('data.directory.rows')
    expect(source).toMatch(/Assign work/)
    expect(source).toMatch(/Assign profile/)
    expect(source).toMatch(/Change availability/)
    expect(source).toMatch(/Manage access/)
  })

  it('performance exposes views with target versus actual', () => {
    const source = read('src/app/(app)/team/performance/page.tsx')
    expect(source).toContain("view === 'overview'")
    expect(source).toContain("view === 'people'")
    expect(source).toContain("view === 'profiles'")
    expect(source).toContain("view === 'channels'")
    expect(source).toContain("view === 'conversions'")
    expect(source).toContain('TeamTargetsReport')
  })
})
