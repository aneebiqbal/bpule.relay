import { NextResponse } from 'next/server'
import { getAuthContext } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import { listPublishedProducts } from '@/lib/knowledge/service'

export const dynamic = 'force-dynamic'

/**
 * GET /api/products — published company products for the caller's organization.
 *
 * Readable by any signed-in org member (a rep needs the list to pick a product
 * in marketing mode). Registration, editing, approval and archiving stay
 * admin-only under /api/admin/products. Only published, unexpired versions are
 * returned, and no prohibited claim is ever surfaced as approved.
 */
export async function GET() {
  const authCtx = await getAuthContext()
  if (!authCtx) return NextResponse.json({ error: 'Not signed in.' }, { status: 401 })

  try {
    const client = await createServerSupabase()
    const products = await listPublishedProducts(client, authCtx.orgId)
    return NextResponse.json({ products })
  } catch (error) {
    console.error('published product list failed:', error)
    return NextResponse.json({ error: 'Failed to load products.' }, { status: 500 })
  }
}
