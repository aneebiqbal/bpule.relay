/**
 * Sender-provenance repair — the deterministic classification behind the
 * historical-attribution repair.
 *
 * The repair must never guess a historical sender. It only:
 *   - removes a seller profile from an INBOUND row (the sender is the client;
 *     a seller profile there is always wrong), and
 *   - rebuilds an OUTBOUND profile from the connected account's own linked
 *     profile (`revenue_identities.profile_id`), which is recorded evidence.
 *
 * Everything else is left untouched and reported: delegated sending is
 * legitimate, a real conflict is surfaced, and a row with no evidence stays
 * unattributed but readable.
 */

export type ProvenanceRepairCategory =
  | 'INBOUND_SELLER_PROFILE'
  | 'OUTBOUND_IDENTITY_PROFILE_MISMATCH'
  | 'OUTBOUND_PROFILE_FROM_IDENTITY'
  | 'DELEGATED'
  | 'CONFLICT'
  | 'MISSING_EVIDENCE'
  | 'OK'

export interface ProvenanceRepairRow {
  id: string
  organizationId: string | null
  direction: 'inbound' | 'outbound'
  repId: string | null
  senderProfileId: string | null
  revenueIdentityId: string | null
  senderAttributionStatus?: string | null
  threadStatus?: string | null
}

export interface ProvenanceRepairContext {
  profiles: ReadonlyArray<{ id: string; repId: string | null }>
  identities: ReadonlyArray<{ id: string; profileId: string | null }>
  /** Per-channel seats (identity_assignments). */
  assignments?: ReadonlyArray<{ revenueIdentityId: string; repId: string }>
  /** Legacy profile coverage seats. Only an active seat is evidence. */
  coverage?: ReadonlyArray<{ profileId: string; repId: string; active?: boolean | null }>
}

export interface ProvenanceRepairDecision {
  rowId: string
  category: ProvenanceRepairCategory
  /** Set only when the row should change. */
  repair: {
    senderProfileId: string | null
    senderAttributionStatus: 'KNOWN' | 'UNKNOWN'
    reason: string
  } | null
  /** Why a deliberately unchanged row is safe to keep. */
  keepReason?: string
}

/** A recorded seat (assignment or active coverage) proves delegated sending. */
export function isDelegatedSend(
  row: Pick<ProvenanceRepairRow, 'repId' | 'senderProfileId' | 'revenueIdentityId'>,
  ctx: ProvenanceRepairContext,
): boolean {
  if (!row.repId) return false
  if (row.revenueIdentityId && ctx.assignments?.some(
    (a) => a.revenueIdentityId === row.revenueIdentityId && a.repId === row.repId,
  )) return true
  if (row.senderProfileId && ctx.coverage?.some(
    (c) => c.profileId === row.senderProfileId && c.repId === row.repId && c.active === true,
  )) return true
  return false
}

export function classifyProvenanceRow(
  row: ProvenanceRepairRow,
  ctx: ProvenanceRepairContext,
): ProvenanceRepairDecision {
  const profile = ctx.profiles.find((p) => p.id === row.senderProfileId)
  const identity = ctx.identities.find((i) => i.id === row.revenueIdentityId)

  // Inbound rows are written by the client. A seller profile on one is a
  // historical copy of the lead's outbound assignment and is always removed.
  if (row.direction === 'inbound') {
    if (row.senderProfileId) {
      return {
        rowId: row.id,
        category: 'INBOUND_SELLER_PROFILE',
        repair: {
          senderProfileId: null,
          senderAttributionStatus: 'UNKNOWN',
          reason: 'Inbound rows are written by the client; the recorded seller profile was a lead-assignment copy.',
        },
      }
    }
    return { rowId: row.id, category: 'OK', repair: null, keepReason: 'Inbound row already carries no seller profile.' }
  }

  // Outbound: the connected account's linked profile is recorded evidence.
  if (identity?.profileId && identity.profileId !== row.senderProfileId) {
    return {
      rowId: row.id,
      category: row.senderProfileId ? 'OUTBOUND_IDENTITY_PROFILE_MISMATCH' : 'OUTBOUND_PROFILE_FROM_IDENTITY',
      repair: {
        senderProfileId: identity.profileId,
        senderAttributionStatus: 'KNOWN',
        reason: `Connected account ${row.revenueIdentityId} is linked to profile ${identity.profileId}.`,
      },
    }
  }

  if (row.senderProfileId) {
    const ownerMismatch = Boolean(profile?.repId && row.repId && profile.repId !== row.repId)
    if (!ownerMismatch) {
      return { rowId: row.id, category: 'OK', repair: null, keepReason: 'Recorded actor owns the sending profile.' }
    }
    if (isDelegatedSend(row, ctx)) {
      return {
        rowId: row.id,
        category: 'DELEGATED',
        repair: null,
        keepReason: 'Actor is recorded as a delegate for this identity/profile.',
      }
    }
    return {
      rowId: row.id,
      category: 'CONFLICT',
      repair: null,
      keepReason: 'Actor does not own the profile and no delegation seat is recorded; left for a human.'
    }
  }

  return {
    rowId: row.id,
    category: 'MISSING_EVIDENCE',
    repair: null,
    keepReason: 'No profile and no connected account; nothing to repair from.',
  }
}

export interface ProvenanceRepairPlan {
  decisions: ProvenanceRepairDecision[]
  counts: Record<ProvenanceRepairCategory, number>
  repairCount: number
  /** Repairs grouped by organization, for tenant-safe execution. */
  byOrganization: Record<string, ProvenanceRepairDecision[]>
}

export function planProvenanceRepair(
  rows: ReadonlyArray<ProvenanceRepairRow>,
  ctx: ProvenanceRepairContext,
): ProvenanceRepairPlan {
  const counts = Object.fromEntries(
    (['INBOUND_SELLER_PROFILE', 'OUTBOUND_IDENTITY_PROFILE_MISMATCH', 'OUTBOUND_PROFILE_FROM_IDENTITY', 'DELEGATED', 'CONFLICT', 'MISSING_EVIDENCE', 'OK'] as const)
      .map((c) => [c, 0]),
  ) as Record<ProvenanceRepairCategory, number>
  const byOrganization: Record<string, ProvenanceRepairDecision[]> = {}
  const decisions = rows.map((row) => {
    const d = classifyProvenanceRow(row, ctx)
    counts[d.category] += 1
    const org = row.organizationId ?? 'unknown'
    ;(byOrganization[org] ??= []).push(d)
    return d
  })
  return {
    decisions,
    counts,
    repairCount: decisions.filter((d) => d.repair).length,
    byOrganization,
  }
}
