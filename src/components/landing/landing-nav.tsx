'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Menu, X } from 'lucide-react'
import './landing.css'

const NAV_ITEMS = [
  { href: '/#intelligence', label: 'Product' },
  { href: '/#workspaces', label: 'Workspaces' },
  { href: '/#growth', label: 'Who it’s for' },
  { href: '/pricing', label: 'Pricing' },
  { href: '/docs', label: 'Docs' },
]

/**
 * LandingNav — quiet, fixed, ink.
 * Transparent over the hero; an ink scrim once the page has moved.
 */
export function LandingNav() {
  const [scrolled, setScrolled] = useState(false)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const className = ['rx-nav', scrolled && 'rx-nav--scrolled', open && 'rx-nav--open'].filter(Boolean).join(' ')

  return (
    <header className={className}>
      <div className="rx-nav__inner">
        <Link href="/" className="rx-nav__logo" aria-label="Relay home">
          <span className="rx-dot" aria-hidden="true" />
          RELAY
        </Link>

        <nav className="rx-nav__links" aria-label="Primary">
          {NAV_ITEMS.map((item) => (
            <Link key={item.href} href={item.href} className="rx-nav__link">
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="rx-nav__right">
          <Link href="/login" className="rx-nav__signin">
            Sign in
          </Link>
          <Link href="/signup" className="rx-nav__cta" data-landing-cta="nav">
            Start free
          </Link>
        </div>

        <button
          type="button"
          className="rx-nav__toggle"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls="rx-nav-mobile"
          aria-label={open ? 'Close menu' : 'Open menu'}
        >
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </div>

      {open && (
        <div className="rx-nav__mobile" id="rx-nav-mobile">
          <nav aria-label="Mobile">
            {NAV_ITEMS.map((item) => (
              <Link key={item.href} href={item.href} onClick={() => setOpen(false)}>
                {item.label}
              </Link>
            ))}
            <Link href="/login" onClick={() => setOpen(false)}>
              Sign in
            </Link>
            <Link href="/signup" className="rx-nav__mobile-cta" onClick={() => setOpen(false)}>
              Start free
            </Link>
          </nav>
        </div>
      )}
    </header>
  )
}
