/**
 * Product marketing guards.
 *
 * Pure, deterministic answers to the two questions marketing mode asks: which
 * revision of a product is this, and may it be pitched at all. No I/O, no AI.
 */
import type { PublishedProduct } from '@/lib/knowledge/service'

/**
 * Revision stamp for a product selection. A product revision is a new
 * knowledge entry row, so the entry id changes; when the key/version are known
 * they are the human-readable equivalent. Any cached prompt, draft or claim set
 * keyed on this string is invalidated by a revision.
 */
export function productRevisionKey(product: {
  id: string
  key?: string | null
  version?: number | null
}): string {
  return product.key && product.version != null
    ? `${product.key}@v${product.version}`
    : product.id
}

/**
 * A product is marketable unless the operator retired it. The knowledge entry
 * can stay published while the product itself is retired, so the catalog checks
 * this separately from the entry status.
 */
export function isMarketableProduct(
  product: Pick<PublishedProduct, 'status'> | null | undefined,
): boolean {
  return Boolean(product) && product?.status !== 'retired'
}
