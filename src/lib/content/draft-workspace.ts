export type DraftWorkspacePlatform = 'linkedin' | 'x'

export function normalizeDraftWorkspacePlatform(platform: string): DraftWorkspacePlatform {
  return platform === 'x' ? 'x' : 'linkedin'
}

/**
 * The regeneration controls send short variant keys ("shorter", "hook", …).
 * Those keys used to be passed to the generator as the idea's angle, which made
 * the core-insight gate reject them as content-free. Map them to a real angle
 * instruction so regeneration has something substantive to write from.
 */
const REGENERATE_ANGLES: Record<string, string> = {
  angle: 'A different angle on the same topic, grounded in a specific mechanism or tradeoff',
  hook: 'A stronger opening hook that poses a specific question or counterintuitive distinction',
  shorter: 'A shorter, tighter version that keeps one concrete mechanism and explains its cause',
  technical: 'A more technical breakdown of the mechanism, including the tradeoff and why it happens',
  personal: 'A more personal version grounded in a specific observed example and what it means',
  longer: 'A longer version that adds a concrete example, the mechanism behind it, and the tradeoff',
}

export function buildRegenerateRequest(variant: string, currentPlatform: string): {
  angle: string
  platform: DraftWorkspacePlatform
} {
  if (variant.startsWith('platform:')) {
    const requested = variant.replace('platform:', '').trim().toLowerCase()
    if (requested !== 'linkedin' && requested !== 'x') {
      throw new Error('This platform is not available for Studio drafts yet.')
    }
    return {
      angle: `A version adapted for ${requested}, because each platform rewards a different structure`,
      platform: requested,
    }
  }

  return {
    angle: REGENERATE_ANGLES[variant] ?? 'A different angle on the same topic, grounded in a specific mechanism or tradeoff',
    platform: normalizeDraftWorkspacePlatform(currentPlatform),
  }
}

export function draftBufferStorageKey(draftId: string): string {
  return `studio:draft-buffer:${draftId}`
}

/**
 * Raised when an autosave carries an `expectedUpdatedAt` that no longer matches
 * the stored draft — another session wrote first. The API turns this into a 409
 * so the editor can surface a conflict instead of silently overwriting.
 */
export class DraftConflictError extends Error {
  constructor(readonly currentUpdatedAt: string) {
    super('This draft was changed in another session.')
    this.name = 'DraftConflictError'
  }
}
