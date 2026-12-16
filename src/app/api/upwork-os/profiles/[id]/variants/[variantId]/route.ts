import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError } from '@/lib/upwork-os/api-context'
import { markVariantApplied } from '@/lib/upwork-os/service'

export const dynamic = 'force-dynamic'

/**
 * POST /api/upwork-os/profiles/[id]/variants/[variantId]
 * Record that this variant was actually applied on Upwork. Only a human can call
 * this; Relay never updates an external profile by itself.
 */
export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string; variantId: string }> },
) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  const { variantId } = await params
  try {
    await markVariantApplied(ctx.store, variantId, ctx.authCtx.repId)
    return NextResponse.json({ ok: true })
  } catch (error) {
    return serverError(error)
  }
}
