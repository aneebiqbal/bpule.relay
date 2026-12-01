"use client"

import * as React from "react"
import { cn } from "cn"

interface TabItem {
  value: string
  label: string
  icon?: React.ComponentType<{ className?: string }>
  count?: number
  /** Explains what the view selects, in one sentence (reference: view tooltips). */
  hint?: string
}

interface TabsProps {
  items: TabItem[]
  value: string
  onChange: (value: string) => void
  className?: string
  /** Accessible name for the tablist (e.g. "Lead views"). */
  ariaLabel?: string
  /** Associates each tab with the panel it controls. */
  panelId?: string
}

export function Tabs({ items, value, onChange, className, ariaLabel, panelId }: TabsProps) {
  const baseId = React.useId()
  const selectedIndex = Math.max(0, items.findIndex((item) => item.value === value))

  const select = (index: number) => {
    const next = (index + items.length) % items.length
    onChange(items[next].value)
    document.getElementById(`${baseId}-${items[next].value}`)?.focus()
  }

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowRight") {
      event.preventDefault()
      select(selectedIndex + 1)
    } else if (event.key === "ArrowLeft") {
      event.preventDefault()
      select(selectedIndex - 1)
    } else if (event.key === "Home") {
      event.preventDefault()
      select(0)
    } else if (event.key === "End") {
      event.preventDefault()
      select(items.length - 1)
    }
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className={cn(
        "inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-line bg-bone-raised p-0.5",
        className
      )}
    >
      {items.map(({ value: itemValue, label, icon: Icon, count, hint }) => {
        const active = itemValue === value
        return (
          <button
            key={itemValue}
            id={`${baseId}-${itemValue}`}
            type="button"
            role="tab"
            aria-selected={active}
            aria-controls={panelId}
            tabIndex={active ? 0 : -1}
            title={hint}
            onClick={() => onChange(itemValue)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors",
              active
                ? "bg-solid text-on-solid shadow-sm"
                : "text-graphite hover:bg-bone hover:text-ink"
            )}
          >
            {Icon && <Icon className={cn("size-3.5", active ? "text-on-solid" : "text-stone")} />}
            <span>{label}</span>
            {typeof count === "number" && (
              <span
                className={cn(
                  "rounded-full px-1.5 py-0.5 text-[10px] font-medium",
                  active ? "bg-on-solid/20 text-on-solid" : "bg-line text-graphite"
                )}
              >
                {count}
              </span>
            )}
          </button>
        )
      })}
    </div>
  )
}

/**
 * WAI-ARIA tabs keyboard behaviour for hand-rolled tablists: ArrowLeft/Right
 * move, Home/End jump, and focus follows the newly selected tab (roving
 * tabindex). Mark the list with `data-tab-list` and each tab with
 * `data-tab-value`; the active tab gets `tabIndex={0}`, the rest `-1`.
 */
export function useTabsKeyboard<T extends string>(
  values: ReadonlyArray<T>,
  value: T,
  onChange: (next: T) => void,
) {
  const selectedIndex = Math.max(0, values.indexOf(value))
  return {
    onKeyDown: (event: React.KeyboardEvent<HTMLElement>) => {
      const select = (index: number) => {
        const next = (index + values.length) % values.length
        onChange(values[next])
        const root = event.currentTarget
        root.querySelector<HTMLElement>(`[data-tab-value="${values[next]}"]`)?.focus()
      }
      if (event.key === "ArrowRight") {
        event.preventDefault()
        select(selectedIndex + 1)
      } else if (event.key === "ArrowLeft") {
        event.preventDefault()
        select(selectedIndex - 1)
      } else if (event.key === "Home") {
        event.preventDefault()
        select(0)
      } else if (event.key === "End") {
        event.preventDefault()
        select(values.length - 1)
      }
    },
  }
}
