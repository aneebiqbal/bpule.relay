import type { DbClient } from '@/lib/db/types'
import type { AuthContext } from '@/lib/auth/organization'
import { emitAction } from '@/lib/action-ledger'
import { reassignAssignedTask } from '@/lib/tasks/assigned-tasks'
import { listExecutableIdentitiesForRep } from '@/lib/coverage/access'
import { notifyForEvent } from '@/lib/notifications/deliver'
import { businessDateForOrg } from '@/lib/org-clock/load'

/**
 * Canonical lead OWNERSHIP reassignment.
 *
 * This is deliberately not a referral: it moves `leads.owner_rep_id` only.
 * Status, sender profile, conversation history and referral attribution are
 * preserved. A referral (`referLead`) is a different operation with its own
 * semantics and event.
 *
 * Guarantees:
 *   - organization-scoped reads and writes (no cross-org leak);
 *   - compare-and-set on the current owner, so two admins cannot silently
 *     overwrite each other (a lost race is reported, never claimed as success);
 *   - the new owner must be executable on the lead's channel identity, unless
 *     the actor is an admin/owner overriding;
 *   - open follow-up tasks bound to the lead move with the owner, through the
 *     canonical task reassignment (audited + notified);
 *   - one immutable LEAD_REASSIGNED ledger event per change.
 */

export interface LeadOwnerChangeItem {
  leadId: string
  /** Null unassigns the lead. */
  toRepId: string | null
}

export interface LeadOwnerChangeResult {
  leadId: string
  ok: boolean
  error: string | null
  fromRepId: string | null
  toRepId: string | null
  followUpsMoved: number
}

export interface LeadOwnerChangeInput {
  orgId: string
  actorRepId: string
  items: LeadOwnerChangeItem[]
  reason?: string | null
  dryRun?: boolean
  /** Default true: move open FOLLOW_UP tasks bound to the lead. */
  moveFollowUps?: boolean
}

interface LeadOwnerRow {
  id: string
  owner_rep_id: string | null
  revenue_identity_id: string | null
  contact_name: string | null
}

export async function reassignLeadOwners(
  client: DbClient,
  auth: AuthContext,
  input: LeadOwnerChangeInput,
): Promise<{ dryRun: boolean; results: LeadOwnerChangeResult[] }> {
  const moveFollowUps = input.moveFollowUps !== false
  const targetRepIds = [...new Set(input.items.map((item) => item.toRepId).filter((id): id is string => Boolean(id)))]
  const repRows = targetRepIds.length
    ? await client
        .from('reps')
        .select('id, name')
        .eq('organization_id', input.orgId)
        .in('id', targetRepIds)
        .limit(200)
    : { data: [] as Array<{ id: string; name: string }>, error: null }
  if (repRows.error) throw repRows.error
  const repNameById = new Map((repRows.data ?? []).map((row) => [row.id as string, row.name as string]))

  const businessDate = await businessDateForOrg(input.orgId, client).catch(() => new Date().toISOString().slice(0, 10))
  const canOverride = auth.isAdmin || auth.isOwner

  const results: LeadOwnerChangeResult[] = []
  for (const item of input.items) {
    const leadRes = await client
      .from('leads')
      .select('id, owner_rep_id, revenue_identity_id, contact_name')
      .eq('id', item.leadId)
      .eq('organization_id', input.orgId)
      .maybeSingle()
    if (leadRes.error || !leadRes.data) {
      results.push({ leadId: item.leadId, ok: false, error: 'Lead not found in this organization', fromRepId: null, toRepId: item.toRepId, followUpsMoved: 0 })
      continue
    }
    const lead = leadRes.data as LeadOwnerRow
    const fromRepId = lead.owner_rep_id ?? null
    const toRepId = item.toRepId

    if (toRepId && !repNameById.has(toRepId)) {
      results.push({ leadId: item.leadId, ok: false, error: 'New owner not found in this organization', fromRepId, toRepId, followUpsMoved: 0 })
      continue
    }
    if (toRepId && toRepId === fromRepId) {
      results.push({ leadId: item.leadId, ok: true, error: null, fromRepId, toRepId, followUpsMoved: 0 })
      continue
    }

    // The new owner must be able to work the lead's channel identity. Admins
    // and owners may override an ineligible target explicitly.
    if (toRepId && lead.revenue_identity_id && !canOverride) {
      const executable = await listExecutableIdentitiesForRep(client, input.orgId, toRepId, businessDate).catch(() => [])
      if (!executable.some((identity) => identity.id === lead.revenue_identity_id)) {
        results.push({
          leadId: item.leadId,
          ok: false,
          error: `${repNameById.get(toRepId) ?? 'Target rep'} cannot work this lead's channel identity`,
          fromRepId,
          toRepId,
          followUpsMoved: 0,
        })
        continue
      }
    }

    const followUpQuery = client
      .from('assigned_tasks')
      .select('id')
      .eq('organization_id', input.orgId)
      .eq('lead_id', item.leadId)
      .eq('kind', 'FOLLOW_UP')
      .in('status', ['OPEN', 'IN_PROGRESS', 'WAITING'])
      .limit(100)
    const followUpRows = fromRepId ? followUpQuery.eq('assignee_rep_id', fromRepId) : followUpQuery
    const { data: followUpTasks, error: followUpError } = await followUpRows
    if (followUpError) throw followUpError

    if (input.dryRun) {
      results.push({ leadId: item.leadId, ok: true, error: null, fromRepId, toRepId, followUpsMoved: moveFollowUps ? (followUpTasks ?? []).length : 0 })
      continue
    }

    // Compare-and-set on the owner we read. Zero rows means someone moved it first.
    const { data: updated, error: updateError } = await client
      .from('leads')
      .update({ owner_rep_id: toRepId })
      .eq('id', item.leadId)
      .eq('organization_id', input.orgId)
      .eq('owner_rep_id', fromRepId)
      .select('id')
      .limit(1)
    if (updateError) {
      results.push({ leadId: item.leadId, ok: false, error: updateError.message, fromRepId, toRepId, followUpsMoved: 0 })
      continue
    }
    if ((updated ?? []).length !== 1) {
      results.push({ leadId: item.leadId, ok: false, error: 'Lead owner changed concurrently', fromRepId, toRepId, followUpsMoved: 0 })
      continue
    }

    let followUpsMoved = 0
    if (moveFollowUps && toRepId) {
      for (const task of followUpTasks ?? []) {
        try {
          await reassignAssignedTask(client, auth, String(task.id), toRepId, input.reason ?? 'Lead ownership transfer')
          followUpsMoved += 1
        } catch {
          // A follow-up that cannot move is reported by the count, never by
          // rolling back the ownership change.
        }
      }
    }

    await emitAction({
      orgId: input.orgId,
      actionType: 'LEAD_REASSIGNED',
      actorType: 'rep',
      actorId: input.actorRepId,
      leadId: item.leadId,
      metadata: {
        from_owner_rep_id: fromRepId,
        to_owner_rep_id: toRepId,
        reason: input.reason ?? null,
        follow_ups_moved: followUpsMoved,
      },
      idempotencyKey: `lead_reassigned:${item.leadId}:${toRepId ?? 'unassigned'}`,
      client,
    })

    if (toRepId) {
      await notifyForEvent(client, input.orgId, {
        kind: 'LEAD_REASSIGNED',
        leadId: item.leadId,
        newOwnerRepId: toRepId,
        previousOwnerRepId: fromRepId,
        actorRepId: input.actorRepId,
        actorName: null,
        person: lead.contact_name || 'A lead',
      }).catch(() => 'failed')
    }

    results.push({ leadId: item.leadId, ok: true, error: null, fromRepId, toRepId, followUpsMoved })
  }

  return { dryRun: input.dryRun === true, results }
}
