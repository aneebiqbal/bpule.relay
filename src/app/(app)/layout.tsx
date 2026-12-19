import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { getCurrentUser } from "@/lib/auth/current";
import { getAuthContext } from "@/lib/auth/organization";
import { isDemoMode } from "@/lib/ai/config";
import { createScoutStore } from "@/lib/store";
import { getAuthProvider } from "@/lib/auth/provider";
import { V4AppShell } from "@/components/v4/v4-app-shell";
import { AppIdentifyWrapper } from "@/components/app-identify-wrapper";
import { ActiveIdentityProvider } from "@/components/workspace/active-identity-provider";
import { ACTIVE_IDENTITY_COOKIE, isIdentityId, type WorkspaceIdentity } from "@/lib/workspace/active-identity";
import { loadSidebarCounts, type SidebarCounts } from "@/lib/operations/sidebar-counts";
import { loadOperatingPolicy } from "@/lib/org-clock/load";
import { catalogChannelLabels, loadActivityCatalog } from "@/lib/execution/activity-catalog";
import { channelLabel, normalizeChannel } from "@/lib/profiles/channel";
import type { SalesChannelRef } from "@/lib/navigation/relay-shell-nav";
import { currentInstant, orgDate } from "@/lib/org-clock";
import { BusinessDayRefresh } from "@/components/clock/business-day-refresh";
import { DeployStatusBanner } from "@/components/deploy-status-banner";
import { ChannelLabelRegistry } from "@/components/ui/channel-label-registry";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default async function AppLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  const user = await getCurrentUser();
  if (!user) {
    try {
      const auth = await getAuthProvider();
      const { user: sessionUser } = await auth.getSession();
      if (sessionUser) {
        redirect("/login?error=no_workspace");
      }
    } catch {
      // Fall through to regular login redirect.
    }
    redirect("/login");
  }
  if (!user.profile) redirect("/onboarding");

  // The organization clock drives every "today" on every page. Read once here
  // so the shell can keep an open session on the current business date.
  const policy = await loadOperatingPolicy(user.organization.id);

  // The store, the auth context and the identity list are independent: run
  // them concurrently instead of as a sequential waterfall (BUG-001).
  const [store, authCtx] = await Promise.all([
    createScoutStore(),
    getAuthContext().catch(() => null),
  ])

  // Registry-backed channel names, shared by the shell and every surface through
  // `ChannelLabelRegistry`. A configured channel is named by its canonical
  // registry entry everywhere, never the "Other" fallback.
  const channelLabels = catalogChannelLabels(
    await loadActivityCatalog(store.getSupabaseClient()).catch(() => ({
      channels: [],
      definitions: [],
      aliases: [],
    })),
  );

  // One workable-identity read feeds both the profile switcher and the sidebar
  // badge scope (primary + active coverage), so the badge and /chats agree.
  const identityDataPromise = (async (): Promise<{
    identities: WorkspaceIdentity[]
    coveredIdentityIds: string[]
  }> => {
    try {
      const workable = authCtx?.isOwner || authCtx?.isAdmin
        ? await store.listRevenueIdentitiesAdmin()
        : await store.listMyWorkableIdentities();
      const active = workable.filter((identity) => identity.status === "active")
      const profileIds = [...new Set(active.map((identity) => identity.profileId).filter((id): id is string => Boolean(id)))]
      const personIdByProfile = new Map<string, string>()
      const personNameById = new Map<string, string>()
      if (profileIds.length > 0) {
        const { data: personRows } = await store
          .getSupabaseClient()
          .from('profiles')
          .select('id, person_id, display_name, full_name, label')
          .eq('organization_id', authCtx?.orgId ?? user.organization.id)
          .in('id', profileIds)
          .limit(500)
        for (const row of (personRows ?? []) as Array<{
          id: string
          person_id: string | null
          display_name: string | null
          full_name: string | null
          label: string | null
        }>) {
          const personId = row.person_id ?? row.id
          personIdByProfile.set(row.id, personId)
          // The canonical profile's name wins — never a channel child's label.
          const isCanonical = row.person_id === null
          const name = row.display_name ?? row.full_name ?? row.label
          if (name && (isCanonical || !personNameById.has(personId))) {
            personNameById.set(personId, name)
          }
        }
      }
      return {
        identities: active.map((identity) => {
          const personId = identity.profileId ? (personIdByProfile.get(identity.profileId) ?? identity.profileId) : null
          return {
            id: identity.id,
            identityName: identity.identityName,
            title: identity.title,
            channel: identity.channel,
            channelId: identity.channelId ?? null,
            channelName:
              channelLabels[identity.channelId ?? identity.channel] ??
              channelLabel(identity.channel),
            profileId: identity.profileId,
            personId,
            personName: personId ? (personNameById.get(personId) ?? null) : null,
          }
        }),
        coveredIdentityIds: workable
          .filter((identity) => (identity as { access?: string }).access === "coverage")
          .map((identity) => identity.id),
      };
    } catch {
      return { identities: [], coveredIdentityIds: [] };
    }
  })();

  const [sendSummary, identityData, sidebarCounts] = await Promise.all([
    store.getSendSummary(),
    identityDataPromise,
    (async (): Promise<SidebarCounts> => {
      if (isDemoMode()) return { inboxNeedsReply: null, actionableTasks: null }
      try {
        const { identities, coveredIdentityIds } = await identityDataPromise
        const policy = await loadOperatingPolicy(user.organization.id).catch(() => null)
        return await loadSidebarCounts(store.getSupabaseClient(), {
          orgId: user.organization.id,
          repId: user.rep.id,
          timeZone: policy?.timezone ?? user.organization.timezone ?? "UTC",
          executableIdentities: identities.map((identity) => ({
            id: identity.id,
            profileId: identity.profileId,
          })),
          coveredIdentityIds,
          orgWide: Boolean(authCtx?.isOwner || authCtx?.isAdmin),
        });
      } catch {
        // Badges are optional chrome: never block the shell on them.
        return { inboxNeedsReply: null, actionableTasks: null };
      }
    })(),
  ]);
  const revenueIdentities = identityData.identities;
  // Channels the caller may operate, each once. The global sidebar never lists
  // individual professional profiles; accounts are selected inside Sales.
  const salesChannels: SalesChannelRef[] = Array.from(
    new Map(
      revenueIdentities.map((identity) => [
        normalizeChannel(identity.channel),
        identity.channelName ?? channelLabel(identity.channel),
      ]),
    ).entries(),
  ).map(([key, label]) => ({ key, label }));

  const cookieStore = await cookies();
  const savedIdentityId = cookieStore.get(ACTIVE_IDENTITY_COOKIE)?.value ?? null;
  const initialActiveId = isIdentityId(savedIdentityId) && revenueIdentities.some((identity) => identity.id === savedIdentityId)
    ? savedIdentityId
    : revenueIdentities[0]?.id ?? null;

  return (
    <>
      <script
        dangerouslySetInnerHTML={{
          __html: `window.__RELAY_AUTH_CONTEXT__=${JSON.stringify({
            isOwner: Boolean(authCtx?.isOwner),
            isAdmin: Boolean(authCtx?.isAdmin),
            isManager: Boolean(authCtx?.isManager),
          })}`,
        }}
      />
      <BusinessDayRefresh
        timezone={policy.timezone}
        dailyResetTime={policy.dailyResetTime}
        businessDate={orgDate(currentInstant(), policy.timezone, policy.dailyResetTime)}
      />
      <DeployStatusBanner />
      <AppIdentifyWrapper
        userId={user.rep.id}
        orgId={user.organization.id}
        role={user.rep.role}
        plan={user.organization.plan}
      >
        <ActiveIdentityProvider identities={revenueIdentities} initialActiveId={initialActiveId}>
          <V4AppShell
            organizationName={user.organization.name}
            repName={user.rep.name}
            role={user.rep.role}
            isOwner={authCtx?.isOwner ?? false}
            isAdmin={authCtx?.isAdmin ?? false}
            isManager={authCtx?.isManager ?? false}
            canGrowth={authCtx?.capabilities.has('ACCESS_RELAY_GROWTH') ?? false}
            demo={isDemoMode()}
            todaySends={sendSummary.todaySends}
            dailyLimit={sendSummary.dailyLimit}
            sidebarCounts={sidebarCounts}
            salesChannels={salesChannels}
          >
            <ChannelLabelRegistry labels={channelLabels}>{children}</ChannelLabelRegistry>
          </V4AppShell>
        </ActiveIdentityProvider>
      </AppIdentifyWrapper>
    </>
  );
}
