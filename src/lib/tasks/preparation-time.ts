/**
 * Preparation time, measured from the canonical `task_events` ledger.
 *
 * `TASK_STARTED` is when the BD began the task; the first `TASK_COMPLETED`
 * after it is when the work was finished. Events are historical and never
 * rewritten, so this is the one honest measure of how long preparation took.
 * A task still in progress reports the elapsed time since it started; no start
 * means no measure — a duration is never invented.
 */

export interface TaskTimingEvent {
  eventType: string
  createdAt: string
}

export function preparationMinutesFromEvents(
  events: ReadonlyArray<TaskTimingEvent>,
  now = Date.now(),
): number | null {
  const ordered = [...events].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  let startedAt: number | null = null
  for (const event of ordered) {
    const at = Date.parse(event.createdAt)
    if (!Number.isFinite(at)) continue
    if (event.eventType === 'TASK_STARTED') {
      if (startedAt === null) startedAt = at
      continue
    }
    if (event.eventType === 'TASK_COMPLETED' && startedAt !== null) {
      const minutes = Math.round((at - startedAt) / 60_000)
      return minutes >= 0 ? minutes : null
    }
  }
  // An in-progress task has a start but no completion: the elapsed time is the
  // honest "preparation so far", never a fabricated completion.
  if (startedAt !== null) {
    const minutes = Math.round((now - startedAt) / 60_000)
    return minutes >= 0 ? minutes : null
  }
  return null
}
