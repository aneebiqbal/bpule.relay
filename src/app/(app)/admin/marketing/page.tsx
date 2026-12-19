import { DashHeader } from "@/components/dashboard/kit";
import { requireGrowthAccess } from "@/lib/auth/growth";
import { createScoutStore } from "@/lib/store";
import { listAllMarketingRows } from "@/lib/growth/marketing";
import { getGrowthProduct, listGrowthProducts } from "@/lib/growth/products";
import { MarketingOps } from "@/components/admin/marketing-ops";
import { ProductSwitcher } from "@/components/admin/product-switcher";

export const dynamic = "force-dynamic";

export default async function AdminMarketingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireGrowthAccess();
  const params = await searchParams;
  const requested = typeof params.product === "string" ? params.product : "relay";
  const store = await createScoutStore();
  const products = await listGrowthProducts(store.getSupabaseClient());
  const product = await getGrowthProduct(store.getSupabaseClient(), requested);
  const productKey = product?.product_key ?? "relay";
  const rows = await listAllMarketingRows(store.getSupabaseClient(), productKey);

  return (
    <div className="space-y-6 pb-10">
      <DashHeader
        eyebrow="Growth"
        title="Marketing ops"
        subtitle="Target keywords, experiments with before/after measurements, AI-search visibility observations and the publishing calendar. Records are human-entered; nothing here invents a ranking or a citation."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <ProductSwitcher
              products={products.map((item) => ({
                product_key: item.product_key,
                name: item.name,
                tagline: item.tagline,
                status: item.status,
              }))}
              value={productKey}
            />
            <a
              href={`/api/admin/marketing/report?range=30&product=${productKey}`}
              className="rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:border-ink/20"
            >
              Export portfolio report
            </a>
          </div>
        }
      />
      <MarketingOps rows={rows} productKey={productKey} />
    </div>
  );
}
