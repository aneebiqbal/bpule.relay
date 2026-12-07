import { redirect } from 'next/navigation'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { PageHeader } from '@/components/ui/page-header'
import { V4Error, V4StatStrip } from '@/components/v4/primitives'
import { KnowledgeManager } from '@/components/admin/knowledge-manager'
import {
  getKnowledgeVersionBlock,
  listKnowledge,
  listRevisions,
  type CompanyKnowledgeEntry,
  type CompanyKnowledgeRevision,
  type KnowledgeVersionBlock,
} from '@/lib/knowledge/service'

export const dynamic = 'force-dynamic'

/**
 * Admin → Knowledge. The single editable source for what the relationship
 * engine may say about this organization. Only published, unexpired entries
 * reach a draft; everything else stays here as working state.
 */
export default async function AdminKnowledgePage() {
  const auth = await getAuthContext()
  if (!auth) redirect('/login')

  let entries: CompanyKnowledgeEntry[]
  let revisions: CompanyKnowledgeRevision[]
  let knowledge: KnowledgeVersionBlock
  try {
    const client = await createServerSupabase()
    ;[entries, revisions, knowledge] = await Promise.all([
      listKnowledge(client, auth.orgId),
      listRevisions(client, auth.orgId),
      getKnowledgeVersionBlock(client, auth.orgId),
    ])
  } catch (error) {
    console.error('company knowledge page load failed:', error)
    return (
      <div className="space-y-5">
        <PageHeader eyebrow="Company" title="Knowledge" description="Approved company knowledge." />
        <V4Error message="Could not load company knowledge." />
      </div>
    )
  }

  const isAdmin = auth.isOwner || auth.isAdmin
  const published = entries.filter((entry) => entry.status === 'published').length
  const drafts = entries.filter((entry) => entry.status === 'draft').length

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Company"
        title="Knowledge"
        description="The only source the relationship engine may use to describe this organization. Edits create a new draft version; nothing downstream changes until it is published."
        meta={
          <span className="inline-flex items-center rounded-full bg-bone-raised px-2.5 py-1 text-[11px] font-medium text-graphite ring-1 ring-line">
            Version {knowledge.version}
          </span>
        }
      />
      <V4StatStrip
        label="Company knowledge"
        items={[
          { key: 'entries', label: 'Versions', value: entries.length },
          { key: 'published', label: 'Published versions', value: published },
          { key: 'drafts', label: 'Draft versions', value: drafts },
          { key: 'active', label: 'Authoritative entries', value: knowledge.entries.length },
          {
            key: 'permissions',
            label: 'Editing',
            value: isAdmin ? 'Admin' : 'Read only',
          },
        ]}
      />
      <KnowledgeManager
        initialEntries={entries}
        initialRevisions={revisions}
        knowledgeVersion={knowledge.version}
        isAdmin={isAdmin}
      />
    </div>
  )
}
