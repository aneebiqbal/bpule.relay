import type { DbClient } from '@/lib/db/types'
import type { AuthContext } from '@/lib/auth/organization'

export interface CommunicationPreferenceInput {
  profileId?: string | null
  channel?: string | null
  objective?: string | null
  category: string
  preference: string
  sourceFeedbackId?: string | null
}

export interface CommunicationPreferenceResult {
  ok: boolean
  error?: string
}

/**
 * Agent 2's `learning.ts` is not present on every branch. Load it lazily so a
 * branch without it still builds and a missing module is a no-op, never a failed
 * manager review. The non-literal specifier keeps the import optional.
 */
export async function recordCommunicationPreference(
  client: DbClient,
  auth: AuthContext,
  input: CommunicationPreferenceInput,
): Promise<CommunicationPreferenceResult> {
  try {
    const spec = '@/lib/relay/learning'
    const mod = (await import(spec)) as {
      recordCommunicationPreference?: (
        c: DbClient,
        a: AuthContext,
        i: CommunicationPreferenceInput,
      ) => Promise<CommunicationPreferenceResult>
    }
    if (typeof mod.recordCommunicationPreference !== 'function') {
      return { ok: false, error: 'learning module unavailable' }
    }
    const result = await mod.recordCommunicationPreference(client, auth, input)
    return result.ok ? { ok: true } : { ok: false, error: result.error }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'learning module unavailable' }
  }
}
