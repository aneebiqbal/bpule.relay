'use client'

import { useEffect } from 'react'
import { useSearchParams } from 'next/navigation'

/**
 * Legacy deep links use `?tab=<section>`. On the consolidated rep page those
 * become scroll targets, so an old bookmark still lands on the right section.
 *
 * The sections stream in, so a single scrollIntoView gets clamped to the then-
 * current document height. Keep correcting until the section actually sits at
 * the top, or give up after a few seconds.
 */
export function RepSectionScroll() {
  const params = useSearchParams()
  const tab = params.get('tab')

  useEffect(() => {
    if (!tab) return
    const OFFSET = 96
    const deadline = Date.now() + 4000
    const timer = setInterval(() => {
      const target = document.getElementById(tab)
      if (target) {
        const top = target.getBoundingClientRect().top
        if (Math.abs(top - OFFSET) > 8) {
          window.scrollTo({ top: window.scrollY + top - OFFSET, behavior: 'instant' })
        }
      }
      if (Date.now() > deadline) clearInterval(timer)
    }, 120)
    return () => clearInterval(timer)
  }, [tab])

  return null
}
