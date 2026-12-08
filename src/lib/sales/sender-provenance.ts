/**
 * Sender provenance — who actually sent a message, through which identity,
 * and how much of that is backed by evidence.
 *
 * The system stores several distinct identities on a message/lead row:
 *   - lead.ownerRepId        (who owns the opportunity)
 *   - messages.repId         (the actor who initiated the send/reply)
 *   - messages.senderProfileId (the persona/profile used for this send)
 *   - messages.revenueIdentityId (the connected platform account)
 *   - profiles.repId         (who owns that profile)
 *
 * These are not interchangeable. A profile being assigned to Daud does not
 * prove Daud sent a particular message; only a recorded actor plus provider
 * evidence does. This module resolves those rows into one honest label and
 * never upgrades an inferred identity to "verified".
 */

import type { Profile } from '@/lib/domain/types'

export type SenderVerification = 'VERIFIED' | 'PARTIALLY_VERIFIED' | 'UNVERIFIED' | 'CONFLICTING'

export type DeliveryState =
  | 'SENT'
  | 'DELIVERED'
  | 'FAILED'
  | 'DRAFT'
  | 'SCHEDULED'
  | 'RECEIVED'
  | 'UNKNOWN'

export type EvidenceSource =
  | 'provider_receipt'
  | 'local_send_event'
  | 'verified_thread_record'
  | 'lead_assignment'
  | 'manual_confirmation'
  | 'inferred'

export interface ProvenanceContext {
  /** Organization profiles, used to resolve a sender profile id to a name. */
  profiles?: ReadonlyArray<Pick<Profile, 'id' | 'repId' | 'platform' | 'displayName' | 'fullName' | 'label'>>
  /** Reps, used to resolve the actor/owner ids to names. */
  reps?: ReadonlyArray<{ id: string; name: string }>
  /** Connected accounts, used to resolve the sending account id to a label. */
  identities?: ReadonlyArray<{ id: string; identityName: string; channel: string }>
  /** Per-channel seats. A seat proves the actor was delegated to the identity. */
  assignments?: ReadonlyArray<{ revenueIdentityId: string; repId: string }>
  /** Legacy profile seats. Only an active seat counts as delegation evidence. */
  coverage?: ReadonlyArray<{ profileId: string; repId: string; active?: boolean | null }>
}

export interface MessageProvenance {
  messageId: string
  direction: 'inbound' | 'outbound'
  deliveryState: DeliveryState
  verification: SenderVerification
  /** Why the verification is what it is — shown verbatim in the UI. */
  explanation: string
  evidenceSource: EvidenceSource
  profileId: string | null
  profileName: string | null
  platform: string | null
  actorRepId: string | null
  actorName: string | null
  accountId: string | null
  accountLabel: string | null
  recipientLeadId: string | null
  sentAt: string | null
  conflicts: string[]
}

export const VERIFICATION_META: Record<SenderVerification, { label: string; tone: 'success' | 'warning' | 'danger' | 'neutral' }> = {
  VERIFIED: { label: 'Verified', tone: 'success' },
  PARTIALLY_VERIFIED: { label: 'Partially verified', tone: 'warning' },
  UNVERIFIED: { label: 'Unverified', tone: 'neutral' },
  CONFLICTING: { label: 'Conflicting', tone: 'danger' },
}

function nameFor(
  profiles: ProvenanceContext['profiles'],
  id: string | null,
): { name: string | null; repId: string | null; platform: string | null } {
  if (!id) return { name: null, repId: null, platform: null }
  const p = profiles?.find((x) => x.id === id)
  if (!p) return { name: null, repId: null, platform: null }
  return {
    name: p.displayName ?? p.fullName ?? p.label ?? null,
    repId: p.repId ?? null,
    platform: p.platform ?? null,
  }
}

function repName(reps: ProvenanceContext['reps'], id: string | null): string | null {
  if (!id) return null
  return reps?.find((r) => r.id === id)?.name ?? null
}

function accountLabel(identities: ProvenanceContext['identities'], id: string | null): { label: string | null; channel: string | null } {
  if (!id) return { label: null, channel: null }
  const row = identities?.find((i) => i.id === id)
  return { label: row?.identityName ?? null, channel: row?.channel ?? null }
}

/** The subset of a message the resolver needs. All fields optional. */
export interface ProvenanceMessage {
  id?: string
  direction?: 'inbound' | 'outbound' | null
  leadId?: string | null
  sentAt?: string | null
  senderProfileId?: string | null
  revenueIdentityId?: string | null
  senderAttributionStatus?: 'KNOWN' | 'UNKNOWN' | string | null
  threadStatus?: 'UNVERIFIED' | 'VERIFIED' | 'DISMISSED' | string | null
  repId?: string | null
  /**
   * Set only by a human review action (confirm / correct). It is never a
   * provider receipt, so a resolved message carrying it is labelled
   * `manual_confirmation` rather than provider-verified.
   */
  senderConfirmedAt?: string | null
  senderConfirmedBy?: string | null
}

/** Drafts have no sent time and must never be labelled as sent. */
export function deliveryStateFor(message: { sentAt?: string | null; direction?: 'inbound' | 'outbound' | null }): DeliveryState {
  if (!message.sentAt) return 'DRAFT'
  if (message.direction === 'inbound') return 'RECEIVED'
  // Outbound: a persisted row with a sent time is a logged send. Delivery
  // receipts are not stored per DM, so we do not claim DELIVERED.
  return 'SENT'
}

/**
 * Resolve one message's sender provenance. Pure: no store access, so it can be
 * unit-tested and reused by every surface (conversation, lead header, admin).
 */
export function resolveMessageProvenance(
  message: ProvenanceMessage,
  ctx: ProvenanceContext = {},
): MessageProvenance {
  const direction = message.direction ?? 'outbound'
  const profile = nameFor(ctx.profiles, message.senderProfileId ?? null)
  const account = accountLabel(ctx.identities, message.revenueIdentityId ?? null)
  const conflicts: string[] = []

  // An inbound reply is verified by the thread-identity record, not by a
  // sending profile. An unverified inbound row is honest about that.
  if (direction === 'inbound') {
    if (message.threadStatus === 'VERIFIED') {
      // A human confirmation is distinct from a provider/thread record: it
      // verifies the participant without inventing a delivery receipt.
      if (message.senderConfirmedAt) {
        const who = repName(ctx.reps, message.senderConfirmedBy ?? null) ?? 'a reviewer'
        return base(message, {
          verification: 'VERIFIED',
          deliveryState: deliveryStateFor(message),
          explanation: `Manually confirmed by ${who} on ${message.senderConfirmedAt.slice(0, 10)}. No provider receipt is stored.`,
          evidenceSource: 'manual_confirmation',
          profileId: message.senderProfileId ?? null,
          profileName: profile.name,
          platform: profile.platform ?? account.channel,
          actorRepId: message.repId ?? null,
          actorName: repName(ctx.reps, message.repId ?? null),
          accountId: message.revenueIdentityId ?? null,
          accountLabel: account.label,
        })
      }
      return base(message, {
        verification: 'VERIFIED',
        deliveryState: deliveryStateFor(message),
        explanation: 'Sender identity confirmed against the original thread.',
        evidenceSource: 'verified_thread_record',
        profileId: message.senderProfileId ?? null,
        profileName: profile.name,
        platform: profile.platform ?? account.channel,
        actorRepId: message.repId ?? null,
        actorName: repName(ctx.reps, message.repId ?? null),
        accountId: message.revenueIdentityId ?? null,
        accountLabel: account.label,
      })
    }
    return base(message, {
      verification: 'UNVERIFIED',
      deliveryState: deliveryStateFor(message),
      explanation: message.threadStatus === 'DISMISSED'
        ? 'This thread was reviewed and dismissed; the sender is not treated as verified.'
        : 'No verified sender record for this reply. Only the recipient side is known.',
      evidenceSource: 'inferred',
      profileId: null,
      profileName: null,
      platform: account.channel,
      actorRepId: null,
      actorName: null,
      accountId: message.revenueIdentityId ?? null,
      accountLabel: account.label,
    })
  }

  // Outbound. A recorded actor and profile make it partially verified at best;
  // there is no provider receipt column, so VERIFIED is never claimed here.
  const attribution = message.senderAttributionStatus ?? null
  if (message.senderProfileId && profile.name) {
    // A recorded seat (identity assignment or active profile coverage) proves
    // the actor was delegated to this profile. That is legitimate, not a
    // conflict; only an unexplained actor/profile mismatch is.
    const delegated = Boolean(
      message.repId && (
        ctx.assignments?.some((a) => a.revenueIdentityId === message.revenueIdentityId && a.repId === message.repId)
        || ctx.coverage?.some((c) => c.profileId === message.senderProfileId && c.repId === message.repId && c.active === true)
      ),
    )
    if (profile.repId && message.repId && profile.repId !== message.repId && !delegated) {
      conflicts.push(`Recorded actor ${repName(ctx.reps, message.repId) ?? message.repId} does not own sending profile ${profile.name}.`)
    }
    // A manual correction is a human assertion about the recorded attribution.
    // It is still not a provider receipt, so it never upgrades to VERIFIED.
    if (message.senderConfirmedAt) {
      const who = repName(ctx.reps, message.senderConfirmedBy ?? null) ?? 'a reviewer'
      const when = message.senderConfirmedAt.slice(0, 10)
      return base(message, {
        verification: conflicts.length > 0 ? 'CONFLICTING' : 'PARTIALLY_VERIFIED',
        deliveryState: deliveryStateFor(message),
        explanation: conflicts.length > 0
          ? `${conflicts.join(' ')} Manually corrected by ${who} on ${when}.`
          : `Manually corrected by ${who} on ${when}. No provider receipt is stored.`,
        evidenceSource: 'manual_confirmation',
        profileId: message.senderProfileId,
        profileName: profile.name,
        platform: profile.platform ?? account.channel,
        actorRepId: message.repId ?? null,
        actorName: repName(ctx.reps, message.repId ?? null),
        accountId: message.revenueIdentityId ?? null,
        accountLabel: account.label,
        conflicts,
      })
    }
    if (attribution === 'UNKNOWN') {
      return base(message, {
        verification: 'CONFLICTING',
        deliveryState: deliveryStateFor(message),
        explanation: `A sending profile (${profile.name}) is recorded, but its attribution status is UNKNOWN. ${conflicts.join(' ')}`.trim(),
        evidenceSource: 'local_send_event',
        profileId: message.senderProfileId,
        profileName: profile.name,
        platform: profile.platform ?? account.channel,
        actorRepId: message.repId ?? null,
        actorName: repName(ctx.reps, message.repId ?? null),
        accountId: message.revenueIdentityId ?? null,
        accountLabel: account.label,
        conflicts,
      })
    }
    return base(message, {
      verification: conflicts.length > 0 ? 'CONFLICTING' : 'PARTIALLY_VERIFIED',
      deliveryState: deliveryStateFor(message),
      explanation: conflicts.length > 0
        ? conflicts.join(' ')
        : delegated
          ? `Authenticated local send record matches sending profile ${profile.name}; the actor is a recorded delegate for it. No provider delivery receipt is stored.`
          : `Authenticated local send record matches sending profile ${profile.name}. No provider delivery receipt is stored.`,
      evidenceSource: 'local_send_event',
      profileId: message.senderProfileId,
      profileName: profile.name,
      platform: profile.platform ?? account.channel,
      actorRepId: message.repId ?? null,
      actorName: repName(ctx.reps, message.repId ?? null),
      accountId: message.revenueIdentityId ?? null,
      accountLabel: account.label,
      conflicts,
    })
  }

  // No sender profile on the row: only the lead assignment can be inferred, and
  // an inference is never presented as a verified sender.
  return base(message, {
    verification: 'UNVERIFIED',
    deliveryState: deliveryStateFor(message),
    explanation: 'No sending profile is recorded on this message. Any profile shown would be inferred from the lead assignment.',
    evidenceSource: 'inferred',
    profileId: null,
    profileName: null,
    platform: account.channel,
    actorRepId: message.repId ?? null,
    actorName: repName(ctx.reps, message.repId ?? null),
    accountId: message.revenueIdentityId ?? null,
    accountLabel: account.label,
  })
}

function base(
  message: ProvenanceMessage,
  over: Partial<MessageProvenance>,
): MessageProvenance {
  return {
    messageId: message.id ?? '',
    direction: message.direction ?? 'outbound',
    deliveryState: over.deliveryState ?? deliveryStateFor(message),
    verification: over.verification ?? 'UNVERIFIED',
    explanation: over.explanation ?? '',
    evidenceSource: over.evidenceSource ?? 'inferred',
    profileId: over.profileId ?? null,
    profileName: over.profileName ?? null,
    platform: over.platform ?? null,
    actorRepId: over.actorRepId ?? null,
    actorName: over.actorName ?? null,
    accountId: over.accountId ?? null,
    accountLabel: over.accountLabel ?? null,
    recipientLeadId: message.leadId ?? null,
    sentAt: message.sentAt ?? null,
    conflicts: over.conflicts ?? [],
  }
}
