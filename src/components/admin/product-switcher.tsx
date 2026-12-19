"use client";

import { useRouter, useSearchParams, usePathname } from "next/navigation";

export interface ProductOption {
  product_key: string;
  name: string;
  tagline: string | null;
  status: string;
}

/** Product selector. Preserves every other query parameter on change. */
export function ProductSwitcher({ products, value }: { products: ProductOption[]; value: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  if (products.length === 0) return null;

  return (
    <label className="inline-flex items-center gap-2 rounded-lg border border-line bg-bone-raised px-3 py-1.5">
      <span className="text-mono-medium text-[10px] uppercase tracking-[0.14em] text-stone">Product</span>
      <select
        value={value}
        onChange={(event) => {
          const params = new URLSearchParams(searchParams.toString());
          params.set("product", event.target.value);
          router.replace(`${pathname}?${params.toString()}`);
        }}
        className="bg-transparent text-[13px] font-medium text-ink outline-none"
      >
        {products.map((product) => (
          <option key={product.product_key} value={product.product_key}>
            {product.name}
          </option>
        ))}
      </select>
    </label>
  );
}
