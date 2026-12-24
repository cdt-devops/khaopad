/**
 * Per-response additions to the CSP that SvelteKit generates.
 *
 * The base policy lives in svelte.config.js (`kit.csp`) and is fixed at
 * build time, so it cannot know about third-party origins an operator
 * switches on at runtime. Those origins are added here, per response,
 * and only when the feature is configured: an install that never sets a
 * Web Analytics token keeps `script-src 'self' 'nonce-…'`.
 */

export type CspAdditions = Partial<Record<string, readonly string[]>>;

/** Cloudflare Web Analytics: the beacon script and where it reports. */
export const CLOUDFLARE_WEB_ANALYTICS_CSP: CspAdditions = {
  "script-src": ["https://static.cloudflareinsights.com"],
  "connect-src": ["https://cloudflareinsights.com"],
};

/** Cloudflare Turnstile widget (script + challenge iframe). */
export const TURNSTILE_CSP: CspAdditions = {
  "script-src": ["https://challenges.cloudflare.com"],
  "frame-src": ["https://challenges.cloudflare.com"],
};

/** Merge addition sets, de-duplicating sources per directive. */
export function mergeCspAdditions(
  ...sets: Array<CspAdditions | null | undefined>
): CspAdditions | null {
  const out: Record<string, string[]> = {};
  for (const set of sets) {
    if (!set) continue;
    for (const [directive, sources] of Object.entries(set)) {
      if (!sources?.length) continue;
      const list = (out[directive] ??= []);
      for (const src of sources) if (!list.includes(src)) list.push(src);
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Append sources to directives of a serialized policy. A directive the
 * policy lacks is created from `default-src` (which it was inheriting)
 * plus the additions, so adding `frame-src x` never loosens or tightens
 * anything else. Sources must be plain origins; anything else is
 * ignored rather than spliced into the header.
 */
export function extendCsp(policy: string, additions: CspAdditions): string {
  const parts = policy
    .split(";")
    .map((p) => p.trim())
    .filter(Boolean);
  const directives = new Map<string, string[]>();
  for (const part of parts) {
    const [name, ...sources] = part.split(/\s+/);
    if (name && !directives.has(name.toLowerCase())) {
      directives.set(name.toLowerCase(), sources);
    }
  }
  const fallback = directives.get("default-src") ?? [];
  for (const [name, sources] of Object.entries(additions)) {
    const clean = (sources ?? []).filter((s) =>
      /^https:\/\/[a-z0-9.-]+(?::\d+)?$/i.test(s),
    );
    if (clean.length === 0) continue;
    const key = name.toLowerCase();
    const list = directives.get(key) ?? [...fallback];
    // 'none' cannot be combined with sources.
    const base = list.filter((s) => s !== "'none'");
    for (const src of clean) if (!base.includes(src)) base.push(src);
    directives.set(key, base);
  }
  return [...directives.entries()]
    .map(([name, sources]) => [name, ...sources].join(" "))
    .join("; ");
}
