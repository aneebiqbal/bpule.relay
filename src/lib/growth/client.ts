/**
 * Client-side growth events.
 *
 * First-party, cookie-less. The visitor id is a random value in localStorage;
 * the session id lives in sessionStorage. Do Not Track and Global Privacy
 * Control are honoured, matching the PostHog configuration.
 *
 * Every payload is a short enum plus counts/ids. No message bodies, drafts,
 * emails or tokens are ever sent from here.
 */
import { normalizeUtm, type UtmValues } from "./filter";

const VISITOR_KEY = "relay_growth_visitor";
const SESSION_KEY = "relay_growth_session";
const ATTRIBUTION_KEY = "relay_growth_attribution";

function dntEnabled(): boolean {
  if (typeof navigator === "undefined") return false;
  if (navigator.doNotTrack === "1" || (navigator as unknown as { globalPrivacyControl?: boolean }).globalPrivacyControl) {
    return true;
  }
  return (window as unknown as { doNotTrack?: string }).doNotTrack === "1";
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the in-memory fallback keeps the session working.
  }
}

export function growthVisitorId(): string {
  let id = read(VISITOR_KEY);
  if (!id) {
    id = typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `visitor-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    write(VISITOR_KEY, id);
  }
  return id;
}

export function growthSessionId(): string {
  try {
    let id = window.sessionStorage.getItem(SESSION_KEY);
    if (!id) {
      id = typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `session-${Date.now()}`;
      window.sessionStorage.setItem(SESSION_KEY, id);
    }
    return id;
  } catch {
    return `session-${Date.now()}`;
  }
}

/** First-touch UTM, stored once so a later signup keeps its original source. */
export function growthAttribution(): UtmValues {
  const stored = read(ATTRIBUTION_KEY);
  if (stored) {
    try {
      return JSON.parse(stored) as UtmValues;
    } catch {
      // fall through to the current URL
    }
  }
  const current = normalizeUtm(
    Object.fromEntries(new URLSearchParams(window.location.search)),
  );
  if (Object.keys(current).length > 0) {
    write(ATTRIBUTION_KEY, JSON.stringify(current));
  }
  return current;
}

export interface GrowthTrackProperties {
  [key: string]: string | number | boolean | undefined;
}

export interface GrowthTrackOptions {
  /**
   * Internal team usage is not growth. `track()` sets this for users in the
   * internal organization so their own testing never inflates the dashboard.
   */
  isTest?: boolean;
}

export function growthTrack(
  event: string,
  properties: GrowthTrackProperties = {},
  options: GrowthTrackOptions = {},
): void {
  if (typeof window === "undefined" || dntEnabled()) return;

  const payload = {
    event,
    properties,
    visitorId: growthVisitorId(),
    sessionId: growthSessionId(),
    utm: growthAttribution(),
    pagePath: window.location.pathname,
    landingPath: read(VISITOR_KEY) ? undefined : window.location.pathname,
    referrer: document.referrer || undefined,
    occurredAt: new Date().toISOString(),
    isTest: options.isTest === true,
  };

  const body = JSON.stringify(payload);
  try {
    if (navigator.sendBeacon) {
      navigator.sendBeacon(
        "/api/growth/collect",
        new Blob([body], { type: "application/json" }),
      );
      return;
    }
    fetch("/api/growth/collect", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Analytics must never break the product.
  }
}
