import { describe, expect, it, vi } from 'vitest'

/**
 * BUG-65 — one failed operation produces one visible error. Identical repeated
 * failures (retry, reconnect, duplicate handler, polling) collapse to a single
 * toast; a genuinely different error still surfaces.
 */
describe('notify dedupe (BUG-65)', () => {
  it('collapses identical repeated errors to one visible toast', async () => {
    vi.resetModules()
    const pushed: Array<Record<string, unknown>> = []
    const mod = await import('@/lib/ui/notify')
    mod.bindToast((toast) => pushed.push(toast as Record<string, unknown>))

    mod.notifyError('Provider failed.', 'Generation failed')
    mod.notifyError('Provider failed.', 'Generation failed')
    mod.notifyError('Provider failed.', 'Generation failed')

    expect(pushed).toHaveLength(1)
    mod.bindToast(null)
  })

  it('shows a different error', async () => {
    vi.resetModules()
    const pushed: Array<Record<string, unknown>> = []
    const mod = await import('@/lib/ui/notify')
    mod.bindToast((toast) => pushed.push(toast as Record<string, unknown>))

    mod.notifyError('Provider failed.', 'Generation failed')
    mod.notifyError('Connection dropped.', 'Generation failed')

    expect(pushed).toHaveLength(2)
    mod.bindToast(null)
  })

  it('ignores an empty message', async () => {
    vi.resetModules()
    const pushed: Array<Record<string, unknown>> = []
    const mod = await import('@/lib/ui/notify')
    mod.bindToast((toast) => pushed.push(toast as Record<string, unknown>))

    mod.notifyError('   ', 'Generation failed')
    expect(pushed).toHaveLength(0)
    mod.bindToast(null)
  })
})
