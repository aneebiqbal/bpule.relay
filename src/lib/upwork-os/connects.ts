/**
 * Connects intelligence — actual confirmed expenditure only.
 *
 * A generated or copied proposal is never Connects spend. Only a confirmed
 * submission (or an explicitly recorded manual spend) enters this summary, so
 * cost-per-reply and cost-per-interview are real ratios, not hopeful ones.
 *
 * Pure: no database.
 */

export interface ConnectsApplication {
  id: string
  jobId: string
  repId: string | null
  profileId: string | null
  connectsSpent: number | null
  boostConnects: number | null
  firstReplyAt: string | null
  interviewAt: string | null
  wonAt: string | null
}

export interface ConnectsLedgerRow {
  profileId: string | null
  repId: string | null
  applicationId: string | null
  connects: number
  boost: number
  recordedAt: string
}

export interface ConnectsGroup {
  profileId: string | null
  repId: string | null
  connects: number
  boost: number
  applications: number
  replies: number
  interviews: number
  contracts: number
  costPerReply: number | null
  costPerInterview: number | null
  costPerAcquisition: number | null
}

export interface ConnectsSummary {
  confirmedConnects: number
  confirmedBoost: number
  applications: number
  replies: number
  interviews: number
  contracts: number
  costPerReply: number | null
  costPerInterview: number | null
  costPerAcquisition: number | null
  byProfile: ConnectsGroup[]
  byRep: ConnectsGroup[]
  /** Profiles with meaningful spend and no commercial outcome. */
  warnings: string[]
}

const ratio = (spend: number, outcomes: number): number | null =>
  outcomes > 0 && spend > 0 ? Math.round((spend / outcomes) * 100) / 100 : null

function group(rows: ConnectsApplication[], ledger: ConnectsLedgerRow[]): ConnectsGroup[] {
  const map = new Map<string, ConnectsGroup>()
  const ensure = (profileId: string | null, repId: string | null) => {
    const key = `${profileId ?? 'none'}|${repId ?? 'none'}`
    let row = map.get(key)
    if (!row) {
      row = { profileId, repId, connects: 0, boost: 0, applications: 0, replies: 0, interviews: 0, contracts: 0, costPerReply: null, costPerInterview: null, costPerAcquisition: null }
      map.set(key, row)
    }
    return row
  }
  for (const app of rows) {
    const row = ensure(app.profileId, app.repId)
    row.applications += 1
    row.connects += app.connectsSpent ?? 0
    row.boost += app.boostConnects ?? 0
    if (app.firstReplyAt) row.replies += 1
    if (app.interviewAt) row.interviews += 1
    if (app.wonAt) row.contracts += 1
  }
  for (const entry of ledger) {
    const row = ensure(entry.profileId, entry.repId)
    row.connects += entry.connects
    row.boost += entry.boost
  }
  for (const row of map.values()) {
    const spend = row.connects + row.boost
    row.costPerReply = ratio(spend, row.replies)
    row.costPerInterview = ratio(spend, row.interviews)
    row.costPerAcquisition = ratio(spend, row.contracts)
  }
  return [...map.values()]
}

export function summarizeConnects(applications: ConnectsApplication[], ledger: ConnectsLedgerRow[] = []): ConnectsSummary {
  const confirmed = applications.filter((a) => (a.connectsSpent ?? 0) > 0 || (a.boostConnects ?? 0) > 0)
  const byProfile = group(confirmed, ledger)
  const byRep = group(confirmed, ledger)

  const confirmedConnects = byProfile.reduce((sum, row) => sum + row.connects, 0)
  const confirmedBoost = byProfile.reduce((sum, row) => sum + row.boost, 0)
  const replies = byProfile.reduce((sum, row) => sum + row.replies, 0)
  const interviews = byProfile.reduce((sum, row) => sum + row.interviews, 0)
  const contracts = byProfile.reduce((sum, row) => sum + row.contracts, 0)
  const spend = confirmedConnects + confirmedBoost

  const warnings: string[] = []
  for (const row of byProfile) {
    if (row.connects >= 40 && row.replies === 0) {
      warnings.push(`${row.profileId ?? 'A profile'}: ${row.connects} Connects spent with no recorded reply.`)
    }
    if (row.connects >= 80 && row.interviews === 0) {
      warnings.push(`${row.profileId ?? 'A profile'}: ${row.connects} Connects spent with no recorded interview.`)
    }
  }

  return {
    confirmedConnects,
    confirmedBoost,
    applications: confirmed.length,
    replies,
    interviews,
    contracts,
    costPerReply: ratio(spend, replies),
    costPerInterview: ratio(spend, interviews),
    costPerAcquisition: ratio(spend, contracts),
    byProfile: byProfile.sort((a, b) => b.connects - a.connects),
    byRep: byRep.sort((a, b) => b.connects - a.connects),
    warnings,
  }
}
