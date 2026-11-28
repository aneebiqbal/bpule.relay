/** Studio feedback copy — one contract for every action that writes. */
export function copyFeedbackLabel(copied: boolean): string {
  return copied ? 'Copied' : 'Copy'
}

export function saveFeedbackLabel(saved: boolean): string {
  return saved ? 'Draft saved' : 'Save draft'
}

export function publishFeedbackLabel(posted: boolean): string {
  // Honest copy: Relay never publishes to LinkedIn, so the action is the rep
  // recording that they posted it themselves.
  return posted ? 'Marked as posted' : 'Mark as posted'
}
