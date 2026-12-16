import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest } from '@/lib/upwork-os/api-context'
import { loadProfileBudgets, saveProfileBudget } from '@/lib/upwork-os/service'

export const dynamic = 'force-dynamic'

/** GET /api/upwork-os/connects/budgets — per-profile internal budgets. */
export async function GET() {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  try {
    return NextResponse.json({ budgets: await loadProfileBudgets(ctx.store, ctx.authCtx.orgId) })
  } catch (error) {
    return serverError(error)
  }
}

/** PUT /api/upwork-os/connects/budgets — admin/owner only. */
export async function PUT(request: Request) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  if (!(ctx.authCtx.isAdmin || ctx.authCtx.isOwner)) {
    return NextResponse.json({ error: 'Administrators only.' }, { status: 403 })
  }
  let body: { profileId?: string; dailyBudget?: number | null; weeklyBudget?: number | null; monthlyBudget?: number | null }
  try {
    body = await request.json()
  } catch {
    return badRequest('Invalid JSON.')
  }
  if (!body.profileId) return badRequest('profileId is required.')
  const num = (value: number | null | undefined): number | null =>
    value == null ? null : (Number.isFinite(value) && value >= 0 ? Math.round(value) : null)
  try {
    await saveProfileBudget(ctx.store, ctx.authCtx.orgId, {
      profileId: body.profileId,
      dailyBudget: num(body.dailyBudget),
      weeklyBudget: num(body.weeklyBudget),
      monthlyBudget: num(body.monthlyBudget),
    })
    return NextResponse.json({ ok: true, budgets: await loadProfileBudgets(ctx.store, ctx.authCtx.orgId) })
  } catch (error) {
    return serverError(error)
  }
}
