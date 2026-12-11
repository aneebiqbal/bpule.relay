/**
 * Lightweight content-hash cache for expensive stable intelligence.
 *
 * Keyed by input content hash, not by model-chain ordering, so cache survives
 * provider/model configuration changes.
 */

interface CacheEntry<T> {
  value: T
  createdAt: number
  inputHash: string
}

export function simpleHash(str: string): string {
  let h = 0
  for (let i = 0; i < str.length; i++) {
    h = ((h << 5) - h + str.charCodeAt(i)) | 0
  }
  return h.toString(36)
}

export interface ContentCacheOptions {
  maxSize?: number
  ttlMs?: number
  version?: string
  /**
   * Key namespace. A multi-instance deployment that injects a shared store must
   * set the SAME namespace on every instance; the default is empty, which keeps
   * each process's entries separate.
   */
  namespace?: string
  /**
   * True only when the backing store is shared across processes. The in-process
   * Map is always process-local, so this is a declaration for callers/telemetry,
   * not a switch that makes the Map shared.
   */
  shared?: boolean
}

/**
 * Process-local by default. `RELAY_CACHE_NAMESPACE` pins a key namespace and
 * `RELAY_CACHE_SHARED=1` records that a shared store is configured. Neither
 * makes the in-process Map shared — a real shared store must be injected at the
 * call site (see docs/RELAY_V17_BACKLOG.md item 7).
 */
export function resolveCacheScope(env: NodeJS.ProcessEnv = process.env): { namespace: string; shared: boolean } {
  return {
    namespace: env.RELAY_CACHE_NAMESPACE?.trim() ?? '',
    shared: env.RELAY_CACHE_SHARED === '1',
  }
}

export class ContentCache<T> {
  private cache = new Map<string, CacheEntry<T>>()
  private maxSize: number
  private ttlMs: number
  private version: string
  private namespace: string
  private isShared: boolean

  constructor(options: ContentCacheOptions = {}) {
    this.maxSize = options.maxSize ?? 200
    this.ttlMs = options.ttlMs ?? 60 * 60 * 1000
    this.version = options.version ?? '1'
    const scope = resolveCacheScope()
    this.namespace = options.namespace ?? scope.namespace
    this.isShared = options.shared ?? scope.shared
  }

  private hash(input: string): string {
    const prefix = this.namespace ? `${this.namespace}:` : ''
    return `${prefix}${this.version}:${simpleHash(input)}`
  }

  /** True when the caller declared a shared backing store. */
  get shared(): boolean {
    return this.isShared
  }

  get(input: string): T | null {
    const key = this.hash(input)
    const entry = this.cache.get(key)
    if (!entry) return null
    if (Date.now() - entry.createdAt > this.ttlMs) {
      this.cache.delete(key)
      return null
    }
    this.cache.delete(key)
    this.cache.set(key, entry)
    return entry.value
  }

  set(input: string, value: T): void {
    const key = this.hash(input)
    this.cache.set(key, { value, createdAt: Date.now(), inputHash: key })
    if (this.cache.size > this.maxSize) {
      const first = this.cache.keys().next().value
      if (typeof first === 'string') this.cache.delete(first)
    }
  }

  invalidate(input: string): void {
    const key = this.hash(input)
    this.cache.delete(key)
  }

  clear(): void {
    this.cache.clear()
  }

  get size(): number {
    return this.cache.size
  }
}
