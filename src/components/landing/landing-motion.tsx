'use client'

import { useEffect } from 'react'

/**
 * LandingMotion — the page's only shared motion script.
 *
 * It renders nothing. After the page is idle it wires four behaviours onto
 * server-rendered markup, all opt-in through data attributes:
 *
 *   [data-rx-reveal]    hidden only once this script arms it, then revealed
 *                       when it enters the viewport. Without JS, or with
 *                       reduced motion, nothing is ever hidden.
 *   [data-rx-scrub]     gets a --p custom property (0→1) as it crosses the
 *                       viewport; CSS turns that into transform-only depth.
 *   [data-rx-magnetic]  leans a few pixels toward a fine pointer.
 *   [data-stage]        tells the story rail which chapter is on screen.
 *   [data-rx-replay]    restarts the hero sequence.
 */
export function LandingMotion() {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('.rx')
    if (!root) return

    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const cleanups: Array<() => void> = []

    const start = () => {
      /* ── Story rail: which chapter is on screen ── */
      const stages = Array.from(root.querySelectorAll<HTMLElement>('[data-stage]'))
      if (stages.length) {
        const stageObserver = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (entry.isIntersecting) {
                const el = entry.target as HTMLElement
                root.dataset.stage = el.dataset.stage
                root.dataset.surface = el.dataset.surface ?? 'ink'
              }
            }
          },
          { rootMargin: '-45% 0px -45% 0px' },
        )
        stages.forEach((el) => stageObserver.observe(el))
        cleanups.push(() => stageObserver.disconnect())
      }

      if (reduced) return
      root.dataset.rxReady = 'true'

      /* ── Replay the hero sequence ── */
      const replay = root.querySelector<HTMLButtonElement>('[data-rx-replay]')
      if (replay) {
        const onReplay = () => {
          root.classList.add('rx-rewind')
          void root.offsetWidth // restart every hero animation from zero
          root.classList.remove('rx-rewind')
        }
        replay.addEventListener('click', onReplay)
        cleanups.push(() => replay.removeEventListener('click', onReplay))
      }

      /* ── Reveal on entry ── */
      const revealObserver = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue
            ;(entry.target as HTMLElement).dataset.rx = 'in'
            revealObserver.unobserve(entry.target)
          }
        },
        { threshold: 0.18, rootMargin: '0px 0px -6% 0px' },
      )
      const viewport = window.innerHeight
      root.querySelectorAll<HTMLElement>('[data-rx-reveal]').forEach((el) => {
        // Anything already on screen stays exactly as the server sent it.
        if (el.getBoundingClientRect().top < viewport * 0.92) return
        el.dataset.rx = 'armed'
        revealObserver.observe(el)
      })
      cleanups.push(() => revealObserver.disconnect())

      /* ── Scroll scrub: --p from 0 to 1 while the element is on screen ── */
      const scrubbed = Array.from(root.querySelectorAll<HTMLElement>('[data-rx-scrub]'))
      if (scrubbed.length) {
        const visible = new Set<HTMLElement>()
        let frame = 0
        const update = () => {
          frame = 0
          const vh = window.innerHeight
          visible.forEach((el) => {
            const rect = el.getBoundingClientRect()
            const p = (vh - rect.top) / (vh + rect.height)
            el.style.setProperty('--p', Math.min(1, Math.max(0, p)).toFixed(3))
          })
        }
        const onScroll = () => {
          if (!frame && visible.size) frame = requestAnimationFrame(update)
        }
        const scrubObserver = new IntersectionObserver((entries) => {
          for (const entry of entries) {
            const el = entry.target as HTMLElement
            if (entry.isIntersecting) visible.add(el)
            else visible.delete(el)
          }
          onScroll()
        })
        scrubbed.forEach((el) => scrubObserver.observe(el))
        window.addEventListener('scroll', onScroll, { passive: true })
        cleanups.push(() => {
          scrubObserver.disconnect()
          window.removeEventListener('scroll', onScroll)
          if (frame) cancelAnimationFrame(frame)
        })
      }

      /* ── Magnetic: fine pointers only ── */
      if (window.matchMedia('(hover: hover) and (pointer: fine)').matches) {
        root.querySelectorAll<HTMLElement>('[data-rx-magnetic]').forEach((el) => {
          const onMove = (event: PointerEvent) => {
            const rect = el.getBoundingClientRect()
            const x = (event.clientX - (rect.left + rect.width / 2)) * 0.22
            const y = (event.clientY - (rect.top + rect.height / 2)) * 0.3
            el.style.setProperty('--mx', `${x.toFixed(1)}px`)
            el.style.setProperty('--my', `${y.toFixed(1)}px`)
          }
          const onLeave = () => {
            el.style.setProperty('--mx', '0px')
            el.style.setProperty('--my', '0px')
          }
          el.addEventListener('pointermove', onMove)
          el.addEventListener('pointerleave', onLeave)
          cleanups.push(() => {
            el.removeEventListener('pointermove', onMove)
            el.removeEventListener('pointerleave', onLeave)
          })
        })
      }
    }

    // Secondary motion waits for the main thread to go quiet.
    const idle = window.requestIdleCallback
      ? window.requestIdleCallback(start, { timeout: 600 })
      : window.setTimeout(start, 120)
    return () => {
      if (window.cancelIdleCallback) window.cancelIdleCallback(idle as number)
      else window.clearTimeout(idle as number)
      cleanups.forEach((fn) => fn())
    }
  }, [])

  return null
}
