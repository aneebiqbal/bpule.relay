"use client";

import { useState } from "react";
import { Pill } from "@/components/dashboard/kit";
import type { SeoMetadataRow } from "@/lib/growth/server";

interface SeoPage {
  path: string;
  label: string;
  group: "Core" | "Docs" | "Legal";
  title: string;
  description: string;
  overrides: SeoMetadataRow | null;
}

interface FormState {
  title: string;
  description: string;
  canonicalPath: string;
  ogTitle: string;
  ogDescription: string;
  ogImage: string;
  robotsIndex: boolean;
}

function emptyForm(page: SeoPage): FormState {
  const o = (page.overrides ?? {}) as Record<string, unknown>;
  return {
    title: (o.title as string) ?? "",
    description: (o.description as string) ?? "",
    canonicalPath: (o.canonical_path as string) ?? "",
    ogTitle: (o.og_title as string) ?? "",
    ogDescription: (o.og_description as string) ?? "",
    ogImage: (o.og_image as string) ?? "",
    robotsIndex: (o.robots_index as boolean) ?? true,
  };
}

export function SeoManager({ pages, productKey = "relay" }: { pages: SeoPage[]; productKey?: string }) {
  const [filter, setFilter] = useState("");
  const [group, setGroup] = useState<string>("all");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [forms, setForms] = useState<Record<string, FormState>>({});
  const [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState<{ path: string; ok: boolean; text: string } | null>(null);
  const [customized, setCustomized] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(pages.map((page) => [page.path, page.overrides !== null])),
  );

  const visible = pages.filter((page) => {
    if (group !== "all" && page.group !== group) return false;
    if (!filter.trim()) return true;
    const needle = filter.trim().toLowerCase();
    return (
      page.path.toLowerCase().includes(needle) ||
      page.label.toLowerCase().includes(needle) ||
      page.title.toLowerCase().includes(needle)
    );
  });

  function open(page: SeoPage) {
    setExpanded(page.path);
    setForms((prev) => ({ ...prev, [page.path]: emptyForm(page) }));
    setMessage(null);
  }

  function update(path: string, patch: Partial<FormState>) {
    setForms((prev) => ({ ...prev, [path]: { ...prev[path], ...patch } }));
  }

  async function save(page: SeoPage) {
    const form = forms[page.path];
    if (!form) return;
    setSaving(page.path);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/seo", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pagePath: page.path, product: productKey, ...form }),
      });
      const json = (await response.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (response.ok && json.ok) {
        setCustomized((prev) => ({ ...prev, [page.path]: true }));
        setMessage({ path: page.path, ok: true, text: "Saved. Applies on the next page render." });
      } else {
        setMessage({ path: page.path, ok: false, text: json.error ?? "Save failed." });
      }
    } catch {
      setMessage({ path: page.path, ok: false, text: "Save failed." });
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="search"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          placeholder="Filter pages"
          aria-label="Filter pages"
          className="w-full max-w-xs rounded-lg border border-line bg-bone px-3 py-1.5 text-[13px] text-ink outline-none transition-colors focus:border-ink/30"
        />
        {["all", "Core", "Docs", "Legal"].map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setGroup(value)}
            aria-pressed={group === value}
            className={`rounded-lg border px-3 py-1.5 text-[12px] font-medium transition-colors ${
              group === value
                ? "border-ink/20 bg-bone-raised text-ink"
                : "border-line bg-bone text-stone hover:text-ink"
            }`}
          >
            {value === "all" ? "All" : value}
          </button>
        ))}
        <span className="text-[11px] text-stone">
          {Object.values(customized).filter(Boolean).length} of {pages.length} pages customized
        </span>
      </div>

      <div className="overflow-hidden rounded-xl border border-line bg-bone-raised">
        {visible.length === 0 ? (
          <p className="px-4 py-8 text-center text-[12px] text-stone">No pages match.</p>
        ) : (
          <ul className="divide-y divide-line/60">
            {visible.map((page) => {
              const isOpen = expanded === page.path;
              const form = forms[page.path] ?? emptyForm(page);
              return (
                <li key={page.path}>
                  <div className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-medium text-ink">{page.label}</p>
                      <p className="truncate font-mono text-[11px] text-stone">{page.path}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <Pill tone={customized[page.path] ? "cobalt" : "neutral"}>
                        {customized[page.path] ? "Customized" : "Default"}
                      </Pill>
                      <button
                        type="button"
                        onClick={() => (isOpen ? setExpanded(null) : open(page))}
                        aria-expanded={isOpen}
                        className="rounded-lg border border-line bg-bone px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:border-ink/20"
                      >
                        {isOpen ? "Close" : "Edit"}
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="border-t border-line/60 bg-bone px-4 py-4">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <Field label="Title" hint="Defaults to the page title when empty.">
                          <input
                            value={form.title}
                            onChange={(event) => update(page.path, { title: event.target.value })}
                            placeholder={page.title}
                            className="mt-1 w-full rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[13px] text-ink outline-none focus:border-ink/30"
                          />
                        </Field>
                        <Field label="Description" hint="Search result summary.">
                          <input
                            value={form.description}
                            onChange={(event) => update(page.path, { description: event.target.value })}
                            placeholder={page.description}
                            className="mt-1 w-full rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[13px] text-ink outline-none focus:border-ink/30"
                          />
                        </Field>
                        <Field label="Canonical path" hint="e.g. /pricing — leave empty to keep the default.">
                          <input
                            value={form.canonicalPath}
                            onChange={(event) => update(page.path, { canonicalPath: event.target.value })}
                            className="mt-1 w-full rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[13px] text-ink outline-none focus:border-ink/30"
                          />
                        </Field>
                        <Field label="OG title" hint="Social preview title.">
                          <input
                            value={form.ogTitle}
                            onChange={(event) => update(page.path, { ogTitle: event.target.value })}
                            className="mt-1 w-full rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[13px] text-ink outline-none focus:border-ink/30"
                          />
                        </Field>
                        <Field label="OG description" hint="Social preview description.">
                          <input
                            value={form.ogDescription}
                            onChange={(event) => update(page.path, { ogDescription: event.target.value })}
                            className="mt-1 w-full rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[13px] text-ink outline-none focus:border-ink/30"
                          />
                        </Field>
                        <Field label="OG image path" hint="Optional. Defaults to the shared OG image.">
                          <input
                            value={form.ogImage}
                            onChange={(event) => update(page.path, { ogImage: event.target.value })}
                            placeholder="/og?title=..."
                            className="mt-1 w-full rounded-lg border border-line bg-bone-raised px-3 py-1.5 text-[13px] text-ink outline-none focus:border-ink/30"
                          />
                        </Field>
                      </div>

                      <label className="mt-4 flex items-center gap-2 text-[13px] text-ink">
                        <input
                          type="checkbox"
                          checked={form.robotsIndex}
                          onChange={(event) => update(page.path, { robotsIndex: event.target.checked })}
                          className="size-4 rounded border-line"
                        />
                        Allow search engines to index this page
                      </label>

                      <div className="mt-4 flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => save(page)}
                          disabled={saving === page.path}
                          className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-bone transition-opacity disabled:opacity-60"
                        >
                          {saving === page.path ? "Saving…" : "Save"}
                        </button>
                        {message?.path === page.path && (
                          <p className={message.ok ? "text-[12px] text-status-success" : "text-[12px] text-status-danger"}>
                            {message.text}
                          </p>
                        )}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[12px] font-medium text-ink">{label}</span>
      {hint && <span className="ml-1 text-[11px] text-stone">{hint}</span>}
      {children}
    </label>
  );
}
