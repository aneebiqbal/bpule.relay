import { DashHeader } from "@/components/dashboard/kit";
import { requireGrowthAccess } from "@/lib/auth/growth";
import { createScoutStore } from "@/lib/store";
import { listAllMarketingRows } from "@/lib/growth/marketing";
import { MarketingOps } from "@/components/admin/marketing-ops";

export const dynamic = "force-dynamic";

export default async function AdminMarketingPage() {
  await requireGrowthAccess();
  const store = await createScoutStore();
  const rows = await listAllMarketingRows(store.getSupabaseClient());

  return (
    <div className="space-y-6 pb-10">
      <DashHeader
        eyebrow="Growth"
        title="Marketing ops"
        subtitle="Target keywords, experiments with before/after measurements, AI-search visibility observations and the publishing calendar. Records are human-entered; nothing here invents a ranking or a citation."
        actions={
          <a
            href="/api/admin/marketing/report?range=30"
            className="rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:border-ink/20"
          >
            Export portfolio report
          </a>
        }
      />
      <MarketingOps rows={rows} />
    </div>
  );
}
