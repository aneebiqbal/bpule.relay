import { Suspense } from 'react'
import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Send, Sparkles } from 'lucide-react'
import { cn } from 'cn'
import { getCurrentUser } from '@/lib/auth/current'
import { getAuthContext } from '@/lib/auth/organization'
import { isProductAdmin } from '@/lib/auth/admin-page'
import { ProfileIntelligenceDashboard } from '@/components/profile-intelligence/dashboard'
import { IdentityPicker } from '@/components/profile-intelligence/identity-picker'
import { DashHeader } from '@/components/dashboard/kit'
import { profileAccess } from '@/lib/profile-intelligence/access'

export const dynamic = 'force-dynamic'

/**
 * Profile Intelligence — enrichment only.
 *
 * People and profile management live in Team (`/team`, `/team/profiles`). This
 * home owns CV batch processing, per-profile source review and duplicate merge.
 * `?tab=identities` keeps the historical deep link working as a read-only
 * sending-identity picker, never a management surface.
 */
export default async function ProfileIntelligencePage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')

  const authCtx = await getAuthContext()
  if (!authCtx) redirect('/login')

  const access = profileAccess(authCtx)
  const isAdmin = isProductAdmin(user, authCtx)
  const params = await searchParams
  const tab = isAdmin && params.tab === 'identities' ? 'identities' : 'enrichment'

  return (
    <div className="space-y-5">
      <DashHeader
        eyebrow={isAdmin ? 'Admin · Profiles' : 'Profiles'}
        title="Profile Intelligence"
        subtitle="Enrich the people in Team: batch CV processing, source review and duplicate merges. People, channels and sending identities are managed in Team."
      />

      {isAdmin && (
        <nav aria-label="Profile intelligence sections" className="flex gap-1 border-b border-line">
          <TabLink href="/profile-intelligence" active={tab === 'enrichment'} icon={<Sparkles className="size-3.5" />}>Enrichment</TabLink>
          <TabLink href="/profile-intelligence?tab=identities" active={tab === 'identities'} icon={<Send className="size-3.5" />}>Sending identities</TabLink>
        </nav>
      )}

      {tab === 'identities' ? (
        <Suspense fallback={<div className="h-[280px] animate-pulse rounded-xl border border-line bg-bone-raised" />}>
          <IdentityPicker />
        </Suspense>
      ) : (
        <ProfileIntelligenceDashboard orgId={authCtx.orgId} isAdmin={access.canMerge} canManage={access.canManage} />
      )}
    </div>
  )
}

function TabLink({ href, active, icon, children }: { href: string; active: boolean; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        '-mb-px inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-[13px] font-medium transition-colors',
        active ? 'border-orange text-ink' : 'border-transparent text-stone hover:text-ink',
      )}
    >
      {icon}{children}
    </Link>
  )
}
