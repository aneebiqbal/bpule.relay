/**
 * In-flight request deduplication.
 *
 * Prevents double-click/refresh/concurrent requests from causing duplicate
 * expensive generations. Same user + same normalized input + same operation
 * within a window reuses in-flight/completed work.
 */

import { resolveCacheScope } from './cache'

interface InFlightEntry<T> {
  promise: Promise<T>
  createdAt: number
}

const inFlightRequests = new Map<string, InFlightEntry<unknown>>()
const DEDUP_WINDOW_MS = 30_000

/** Namespaced so a multi-instance deployment can isolate or share in-flight work. */
function scopedKey(key: string): string {
  const { namespace } = resolveCacheScope()
  return namespace ? `${namespace}:${key}` : key
}

export async function deduplicated<T>(
  key: string,
  fn: () => Promise<T>,
): Promise<T> {
  const scoped = scopedKey(key)
  const existing = inFlightRequests.get(scoped)
  if (existing && Date.now() - existing.createdAt < DEDUP_WINDOW_MS) {
    return existing.promise as Promise<T>
  }

  const promise = fn().finally(() => {
    const current = inFlightRequests.get(scoped)
    if (current && current.promise === promise) {
      inFlightRequests.delete(scoped)
    }
  })

  inFlightRequests.set(scoped, { promise, createdAt: Date.now() })
  return promise
}

export function clearDedup(): void {
  inFlightRequests.clear()
}
