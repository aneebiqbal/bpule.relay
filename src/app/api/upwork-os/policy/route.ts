import { NextResponse } from 'next/server'
import { osContext, unauthorized, serverError, badRequest } from '@/lib/upwork-os/api-context'
import { loadOrgPolicy, saveOrgPolicy } from '@/lib/upwork-os/service'

export const dynamic = 'force-dynamic'

/** GET /api/upwork-os/policy — the configurable rapid-application policy. */
export async function GET() {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  try {
    return NextResponse.json({ policy: await loadOrgPolicy(ctx.store, ctx.authCtx.orgId) })
  } catch (error) {
    return serverError(error)
  }
}

/** PUT /api/upwork-os/policy — owner/admin only. */
export async function PUT(request: Request) {
  const ctx = await osContext()
  if (!ctx) return unauthorized()
  if (!(ctx.authCtx.isAdmin || ctx.authCtx.isOwner)) {
    return NextResponse.json({ error: 'Administrators only.' }, { status: 403 })
  }
  let body: {
    freshnessEnabled?: boolean
    freshnessFreshMinutes?: number
    freshnessPriorityMinutes?: number
    connectsDailyBudget?: number | null
    connectsWeeklyBudget?: number | null
    connectsMonthlyBudget?: number | null
    connectsWarningPercent?: number | null
    connectsApprovalThreshold?: number | null
  }
  try {
    body = await request.json()
  } catch {
    return badRequest('Invalid JSON.')
  }
  try {
    const current = await loadOrgPolicy(ctx.store, ctx.authCtx.orgId)
    const budget = (value: number | null | undefined, fallback: number | null): number | null => {
      if (value == null) return fallback
      if (!Number.isFinite(value) || value < 0) return fallback
      return Math.round(value)
    }
    const next = {
      enabled: typeof body.freshnessEnabled === 'boolean' ? body.freshnessEnabled : current.enabled,
      freshMinutes: typeof body.freshnessFreshMinutes === 'number' ? body.freshnessFreshMinutes : current.freshMinutes,
      priorityMinutes: typeof body.freshnessPriorityMinutes === 'number' ? body.freshnessPriorityMinutes : current.priorityMinutes,
      dailyBudget: budget(body.connectsDailyBudget, current.dailyBudget),
      weeklyBudget: budget(body.connectsWeeklyBudget, current.weeklyBudget),
      monthlyBudget: budget(body.connectsMonthlyBudget, current.monthlyBudget),
      warningPercent: budget(body.connectsWarningPercent, current.warningPercent),
      approvalThreshold: budget(body.connectsApprovalThreshold, current.approvalThreshold),
    }
    await saveOrgPolicy(ctx.store, ctx.authCtx.orgId, next)
    return NextResponse.json({ ok: true, policy: await loadOrgPolicy(ctx.store, ctx.authCtx.orgId) })
  } catch (error) {
    return serverError(error)
  }
}
