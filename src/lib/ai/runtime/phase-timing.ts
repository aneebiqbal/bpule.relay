/**
 * Opt-in phase timing for the AI runtime.
 *
 * Zero cost unless RELAY_AI_PHASE_TIMING=1: `startPhases()` reads the env once
 * per generation and every `markPhase()` returns immediately when disabled. The
 * latest timing is kept so a serial benchmark can read it without threading a
 * handle through every caller.
 */
export interface PhaseTiming {
  startedAt: number
  marks: Array<{ name: string; atMs: number }>
  phases: Array<{ name: string; ms: number }>
  totalMs: number
}

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

export function startPhases(): PhaseTiming | null {
  if (process.env.RELAY_AI_PHASE_TIMING !== '1') return null
  return { startedAt: now(), marks: [], phases: [], totalMs: 0 }
}

export function markPhase(t: PhaseTiming | null, name: string): void {
  if (!t) return
  const atMs = now() - t.startedAt
  const prev = t.marks.length > 0 ? t.marks[t.marks.length - 1].atMs : 0
  t.marks.push({ name, atMs })
  t.phases.push({ name, ms: Math.round((atMs - prev) * 100) / 100 })
}

export function finishPhases(t: PhaseTiming | null): PhaseTiming | null {
  if (!t) return null
  t.totalMs = Math.round((now() - t.startedAt) * 100) / 100
  return t
}

let last: PhaseTiming | null = null

/** Record the most recent completed timing (serial benchmarks read this). */
export function setLastPhaseTiming(t: PhaseTiming | null): void {
  if (t) last = t
}

export function getLastPhaseTiming(): PhaseTiming | null {
  return last
}
