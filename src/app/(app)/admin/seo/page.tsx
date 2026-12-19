import { DashHeader } from "@/components/dashboard/kit";
import { requireGrowthAccess } from "@/lib/auth/growth";
import { createScoutStore } from "@/lib/store";
import { listSeoMetadata, type SeoMetadataRow } from "@/lib/growth/server";
import { PUBLIC_PAGES } from "@/lib/seo/public-pages";
import { getGrowthProduct, listGrowthProducts } from "@/lib/growth/products";
import { SeoManager } from "@/components/admin/seo-manager";
import { ProductSwitcher } from "@/components/admin/product-switcher";

export const dynamic = "force-dynamic";

export default async function AdminSeoPage({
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
  const rows = await listSeoMetadata(store.getSupabaseClient(), productKey);
  const byPath: Record<string, SeoMetadataRow> = {};
  for (const row of rows) byPath[row.page_path] = row;

  const pages = PUBLIC_PAGES.map((page) => ({ ...page, overrides: byPath[page.path] ?? null }));

  return (
    <div className="space-y-6 pb-10">
      <DashHeader
        eyebrow="Growth"
        title="SEO metadata"
        subtitle="Edit the title, description, canonical and social preview for every public page. Changes apply to the next page render; no deploy needed."
        actions={
          <ProductSwitcher
            products={products.map((item) => ({
              product_key: item.product_key,
              name: item.name,
              tagline: item.tagline,
              status: item.status,
            }))}
            value={productKey}
          />
        }
      />
      <SeoManager pages={pages} productKey={productKey} />
    </div>
  );
}
