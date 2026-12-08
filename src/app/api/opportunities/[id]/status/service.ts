import type { DbClient } from '@/lib/db/types'
import type { DossierStatus } from '@/lib/opportunities/dossier'

/** The only statuses this surface may set. Conversion owns CONVERTED. */
export type SettableDossierStatus = 'QUALIFIED' | 'ARCHIVED'

export interface DossierStatusTransition {
  status: DossierStatus
  changed: boolean
  /** Machine-readable reason when the request was refused or a no-op. */
  reason?: 'invalid' | 'converted'
}

export class DossierStatusError extends Error {
  constructor(message: string, readonly status: 400 | 404 | 409 = 400) {
    super(message)
  }
}

const SETTABLE: readonly DossierStatus[] = ['QUALIFIED', 'ARCHIVED']

/**
 * Pure transition rule. Deterministic and idempotent: re-applying the current
 * status is a no-op, CONVERTED is owned by the convert path, and OPEN is never
 * written from here.
 */
export function resolveDossierStatus(
  current: DossierStatus | null | undefined,
  requested: string,
): DossierStatusTransition {
  if (!SETTABLE.includes(requested as DossierStatus)) {
    return { status: current ?? 'OPEN', changed: false, reason: 'invalid' }
  }
  const target = requested as DossierStatus
  if (current === 'CONVERTED') {
    return { status: current, changed: false, reason: 'converted' }
  }
  if (current === target) return { status: current, changed: false }
  return { status: target, changed: true }
}

/**
 * Set a dossier's status. Idempotent: the same request returns `changed: false`
 * and writes nothing the second time. The row is addressed by id AND
 * organization_id so one org can never move another org's dossier.
 */
export async function setDossierStatus(
  client: DbClient,
  orgId: string,
  id: string,
  requested: string,
): Promise<DossierStatusTransition> {
  if (requested !== 'QUALIFIED' && requested !== 'ARCHIVED') {
    throw new DossierStatusError('Status must be QUALIFIED or ARCHIVED.', 400)
  }

  const { data, error } = await client
    .from('opportunity_dossiers')
    .select('status')
    .eq('id', id)
    .eq('organization_id', orgId)
    .maybeSingle()
  if (error) throw error
  if (!data) throw new DossierStatusError('Opportunity not found.', 404)

  const transition = resolveDossierStatus(data.status as DossierStatus, requested)
  if (transition.reason === 'converted') {
    throw new DossierStatusError('A converted opportunity is managed by its lead.', 409)
  }
  if (!transition.changed) return transition

  const { error: updateError } = await client
    .from('opportunity_dossiers')
    .update({ status: transition.status, updated_at: new Date().toISOString() })
    .eq('id', id)
    .eq('organization_id', orgId)
  if (updateError) throw updateError
  return transition
}
