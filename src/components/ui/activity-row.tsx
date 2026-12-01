'use client'

import Link from 'next/link'
import { ChevronRight } from 'lucide-react'

export function ActivityRow({
  time,
  label,
  detail,
  href,
}: {
  time: string
  label: string
  detail?: string
  href?: string
}) {
  const body = (
    <>
      {/* Client-local clock: suppress the server/client text mismatch. */}
      <span
        suppressHydrationWarning
        className="w-10 shrink-0 pt-0.5 text-right text-mono-medium text-[11px] tabular-nums text-stone"
      >
        {time}
      </span>
      <span className="flex w-3 shrink-0 flex-col items-center" aria-hidden>
        <span className="mt-1 size-1.5 rounded-full bg-orange" />
        <span className="w-px flex-1 bg-line" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] text-ink">{label}</span>
        {detail && <span className="block truncate text-[11px] text-graphite">{detail}</span>}
      </span>
      {href && <ChevronRight className="size-3.5 shrink-0 self-center text-stone" aria-hidden />}
    </>
  )
  if (href) {
    return (
      <li>
        <Link href={href} className="flex gap-3 px-4 py-2.5 transition-colors hover:bg-bone/60">
          {body}
        </Link>
      </li>
    )
  }
  return <li className="flex gap-3 px-4 py-2.5">{body}</li>
}
