import { NextResponse } from 'next/server'
import { getAuthContext, can } from '@/lib/auth/organization'
import { createServerSupabase } from '@/lib/supabase/server'
import {
  listKnowledge,
  projectPublishedProducts,
  registerProduct,
} from '@/lib/knowledge/service'

export const dynamic = 'force-dynamic'

/**
 * Admin-only product management. Products are versioned company-knowledge
 * entries (category 'product'), so the workspace read path stays canonical.
 *
 *   GET  /api/admin/products        → every product version + published view
 *   POST /api/admin/products        → register a draft product
 */
async function requireAdmin() {
  const authCtx = await getAuthContext()
  if (!authCtx) return { error: NextResponse.json({ error: 'Not signed in.' }, { status: 401 }) }
  if (!can(authCtx, 'MANAGE_ORG_SETTINGS')) {
    return { error: NextResponse.json({ error: 'Not authorized.' }, { status: 403 }) }
  }
  return { authCtx, client: await createServerSupabase() }
}

function parseExpiry(value: unknown): string | null | undefined {
  if (value === undefined) return undefined
  if (value === null) return null
  if (typeof value !== 'string' || !value.trim()) return null
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) throw new Error('INVALID_EXPIRES_AT')
  return new Date(parsed).toISOString()
}

export async function GET() {
  const auth = await requireAdmin()
  if (auth.error) return auth.error

  try {
    const entries = (await listKnowledge(auth.client, auth.authCtx.orgId))
      .filter((entry) => entry.category === 'product')
    return NextResponse.json({ entries, products: projectPublishedProducts(entries) })
  } catch (error) {
    console.error('product list failed:', error)
    return NextResponse.json({ error: 'Failed to load products.' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  const auth = await requireAdmin()
  if (auth.error) return auth.error

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })

  try {
    const entry = await registerProduct(auth.client, {
      orgId: auth.authCtx.orgId,
      actorRepId: auth.authCtx.repId,
      profile: body.profile,
      key: typeof body.key === 'string' ? body.key : undefined,
      expiresAt: parseExpiry(body.expiresAt),
    })
    return NextResponse.json({ entry }, { status: 201 })
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error'
    const status = message.startsWith('INVALID_') ? 400 : 500
    if (status === 500) console.error('product register failed:', error)
    return NextResponse.json(
      { error: status === 400 ? message : 'Failed to register product.' },
      { status },
    )
  }
}
