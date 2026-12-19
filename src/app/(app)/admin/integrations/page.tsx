import { DashHeader } from "@/components/dashboard/kit";
import { requireGrowthAccess } from "@/lib/auth/growth";
import { verifyIntegrations } from "@/lib/analytics/integrations";
import { IntegrationStatus } from "@/components/admin/integration-status";

export const dynamic = "force-dynamic";

export default async function AdminIntegrationsPage() {
  await requireGrowthAccess();
  const integrations = await verifyIntegrations();

  return (
    <div className="space-y-6 pb-10">
      <DashHeader
        eyebrow="Growth"
        title="Marketing integrations"
        subtitle="Every integration is opt-in. Configure an environment variable and redeploy; the first-party growth events keep working either way."
      />
      <IntegrationStatus initial={integrations} />
    </div>
  );
}
