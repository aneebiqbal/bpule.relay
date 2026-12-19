import { requireGrowthAccess } from "@/lib/auth/growth";
import { createScoutStore } from "@/lib/store";
import { getGrowthProduct, listGrowthProducts } from "@/lib/growth/products";
import { listOpportunities } from "@/lib/growth/opportunities";
import { buildDailyQueue, buildDailyReport, getDailyReport } from "@/lib/growth/queue";
import { growthConfigStatus, listGrowthEventRows } from "@/lib/growth/server";
import { summarizeGrowth } from "@/lib/growth/metrics";
import { GrowthHome } from "@/components/admin/growth-home";

export const dynamic = "force-dynamic";

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export default async function AdminGrowthPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const auth = await requireGrowthAccess();
  const params = await searchParams;
  const requested = typeof params.product === "string" ? params.product : "relay";

  const store = await createScoutStore();
  const client = store.getSupabaseClient();
  const products = await listGrowthProducts(client);
  const product = (await getGrowthProduct(client, requested)) ??
    (await getGrowthProduct(client, "relay")) ?? {
      id: "relay",
      product_key: "relay",
      name: "Relay",
      tagline: null,
      website: null,
      positioning: null,
      audience: null,
      competitors: [],
      goals: [],
      channels: [],
      status: "active" as const,
      sort_order: 0,
    };

  const date = today();
  const [queue, opportunities] = await Promise.all([
    buildDailyQueue(client, auth.repId, product.product_key, date),
    listOpportunities(client, product.product_key),
  ]);

  const existingReport = await getDailyReport(client, product.product_key, date);
  const report = existingReport ?? (await buildDailyReport(client, product.product_key, date));
  const rows = await listGrowthEventRows(client, { from: date, to: date, productKey: product.product_key });
  const metrics = summarizeGrowth(rows, { from: date, to: date });
  const config = growthConfigStatus();

  return (
    <GrowthHome
      products={products}
      product={product}
      queue={queue}
      opportunities={opportunities}
      report={report}
      metrics={metrics}
      config={config}
    />
  );
}
