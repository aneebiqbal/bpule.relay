/**
 * Traffic exclusion rules for growth analytics.
 *
 * Pure functions only, so the exact rules are unit-testable and the ingestion
 * path stays a thin adapter. Three categories are excluded from every report:
 *
 *   bot     — known crawler/user-agent patterns.
 *   internal— traffic from our own hostnames or office/VPN IP ranges.
 *   test    — test accounts and QA sessions.
 */

const BOT_UA_PATTERNS = [
  /bot/i,
  /crawler/i,
  /spider/i,
  /slurp/i,
  /baidu/i,
  /yandex/i,
  /bingpreview/i,
  /petalbot/i,
  /applebot/i,
  /googlebot/i,
  /ahrefs/i,
  /semrush/i,
  /mj12/i,
  /dotbot/i,
  /pingdom/i,
  /uptime/i,
  /monitor/i,
  / lighthouse/i,
  /pagespeed/i,
  /headlesschrome/i,
  /phantomjs/i,
  /selenium/i,
  /playwright/i,
  /cypress/i,
  /python-requests/i,
  /curl/i,
  /wget/i,
  /go-http-client/i,
  /okhttp/i,
  /libwww-perl/i,
  /java\//i,
  /httpie/i,
  /postman/i,
  /insomnia/i,
];

/** Known automated clients. Empty/missing UA is treated as a bot. */
export function isBotUserAgent(userAgent: string | null | undefined): boolean {
  if (!userAgent || userAgent.trim().length === 0) return true;
  return BOT_UA_PATTERNS.some((pattern) => pattern.test(userAgent));
}

export function deviceClassFromUserAgent(
  userAgent: string | null | undefined,
): "mobile" | "tablet" | "desktop" {
  const ua = userAgent ?? "";
  if (/ipad|tablet|android(?!.*mobile)/i.test(ua)) return "tablet";
  if (/mobi|iphone|ipod|android/i.test(ua)) return "mobile";
  return "desktop";
}

export function referrerHost(referrer: string | null | undefined): string | null {
  if (!referrer) return null;
  try {
    const host = new URL(referrer).hostname;
    // First-party referrals carry no acquisition signal.
    return host || null;
  } catch {
    return null;
  }
}

/** Split a comma/space separated env list. */
function list(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(/[,\s]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    value = value * 256 + n;
  }
  return value;
}

export function isInternalIp(
  ip: string | null | undefined,
  cidrs: readonly string[],
): boolean {
  if (!ip) return false;
  const address = ipv4ToInt(ip);
  if (address === null) return false;
  for (const cidr of cidrs) {
    const [range, bitsRaw] = cidr.split("/");
    const network = ipv4ToInt(range);
    if (network === null) continue;
    const bits = bitsRaw ? Number(bitsRaw) : 32;
    if (!Number.isFinite(bits) || bits < 0 || bits > 32) continue;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    if ((address >>> 0) === (network >>> 0)) return true;
    if (((address & mask) >>> 0) === ((network & mask) >>> 0)) return true;
  }
  return false;
}

export interface ExclusionInput {
  userAgent?: string | null;
  ip?: string | null;
  hostname?: string | null;
  email?: string | null;
  isTest?: boolean;
  /** Hostnames that belong to us (staging, internal tools). */
  internalHostnames?: readonly string[];
  /** IPv4 addresses/CIDRs that belong to us. */
  internalIps?: readonly string[];
  /** Email domains that mark a test account. */
  testEmailDomains?: readonly string[];
}

export type ExclusionReason = "bot" | "internal" | "test";

/**
 * Decide whether a hit is excluded. Returns the reason, or null when the hit is
 * real and should be counted.
 */
export function resolveExclusion(input: ExclusionInput): ExclusionReason | null {
  if (isBotUserAgent(input.userAgent)) return "bot";

  const hostnames = (input.internalHostnames ?? []).map((h) => h.toLowerCase());
  if (input.hostname && hostnames.includes(input.hostname.toLowerCase())) {
    return "internal";
  }

  const ips = input.internalIps ?? [];
  if (isInternalIp(input.ip, ips)) return "internal";

  if (input.isTest) return "test";
  const domains = (input.testEmailDomains ?? []).map((d) => d.toLowerCase());
  if (input.email && domains.length > 0) {
    const domain = input.email.split("@")[1]?.toLowerCase();
    if (domain && domains.includes(domain)) return "test";
  }

  return null;
}

/** Resolve the exclusion lists from the environment. */
export function exclusionConfigFromEnv(env: NodeJS.ProcessEnv = process.env) {
  return {
    internalHostnames: list(env.RELAY_ANALYTICS_EXCLUDE_HOSTNAMES),
    internalIps: list(env.RELAY_INTERNAL_IPS),
    testEmailDomains: list(env.RELAY_GROWTH_TEST_EMAIL_DOMAINS).length
      ? list(env.RELAY_GROWTH_TEST_EMAIL_DOMAINS)
      : ["bpulse.dev"],
  };
}

const UTM_KEYS = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
] as const;

export type UtmValues = Partial<Record<(typeof UTM_KEYS)[number], string>>;

/** Normalize UTM parameters: trimmed, length-capped, lowercased source/medium. */
export function normalizeUtm(
  raw: Record<string, unknown> | null | undefined,
): UtmValues {
  const out: UtmValues = {};
  if (!raw) return out;
  for (const key of UTM_KEYS) {
    const value = raw[key];
    if (typeof value !== "string") continue;
    const cleaned = value.trim().slice(0, 150);
    if (!cleaned) continue;
    out[key] = key === "utm_source" || key === "utm_medium"
      ? cleaned.toLowerCase()
      : cleaned;
  }
  return out;
}

/** Group a source/medium pair into one label, e.g. "google / cpc". */
export function sourceLabel(utm: UtmValues): string {
  const source = utm.utm_source ?? "(direct)";
  const medium = utm.utm_medium ?? "(none)";
  return `${source} / ${medium}`;
}
