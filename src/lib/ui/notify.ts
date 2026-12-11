import type { ToastInput } from '@/components/ui/toast'

type Push = (toast: ToastInput) => void

let pushToast: Push | null = null
let lastKey = ''
let lastAt = 0

export function bindToast(push: Push | null) {
  pushToast = push
}

/**
 * Show a toast. Identical messages inside the dedupe window collapse to one, so
 * a repeated failure (retry, reconnect, duplicate handler, polling) produces a
 * single visible error instead of a stack of toasts (BUG-65).
 */
const NOTIFY_DEDUPE_MS = 30_000

export function notify(toast: ToastInput) {
  const key = `${toast.variant ?? 'default'}|${toast.title ?? ''}|${toast.description ?? ''}`
  const now = Date.now()
  if (key === lastKey && now - lastAt < NOTIFY_DEDUPE_MS) return
  lastKey = key
  lastAt = now
  pushToast?.(toast)
}

export function notifyError(description: string, title = 'Something failed') {
  const message = description.trim()
  if (!message) return
  notify({ title, description: message, variant: 'destructive' })
}

export function notifySuccess(description: string, title = 'Done') {
  const message = description.trim()
  if (!message) return
  notify({ title, description: message, variant: 'success' })
}
