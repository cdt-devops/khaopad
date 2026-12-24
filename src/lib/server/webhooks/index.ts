/**
 * Webhook dispatcher (v2.0d).
 *
 * Fires registered webhooks on platform events. Best-effort: a
 * delivery failure NEVER breaks the action that triggered it. The
 * dispatcher writes a `webhook_deliveries` row for every attempt
 * (success or fail) so the operator can debug from the CMS.
 *
 * Signing: every request carries an `X-Khaopad-Signature` header
 * with `sha256=<hex>` HMAC of the raw body using the webhook's
 * stored secret. Receivers verify in the standard way.
 *
 * Retry strategy (deliberately simple for v2.0d):
 *   - Up to 3 attempts inline (this request).
 *   - Backoff: 250ms, 1500ms between attempts.
 *   - No persistent retry queue — a future v2.x can drain
 *     `webhook_deliveries.next_attempt_at` rows on a cron tick.
 *   - We do schedule `next_attempt_at` on the failed-final row for
 *     forward-compat with that future cron worker.
 */
import type {
  ContentProvider,
  WebhookEvent,
  WebhookRecord,
} from "$lib/server/content/types";
import { validateWebhookUrl } from "./url";

const MAX_INLINE_ATTEMPTS = 3;
const BACKOFF_MS = [250, 1500] as const;
const REQUEST_TIMEOUT_MS = 5000;
/** Stored response excerpt, in characters. */
const EXCERPT_CHARS = 256;
/** Most bytes read from a receiver's response body. */
const MAX_RESPONSE_BYTES = 4096;

/**
 * Read at most `MAX_RESPONSE_BYTES` of a response body as text, then
 * cancel the rest, so a huge or endless body costs nothing.
 */
async function readExcerpt(res: Response): Promise<string | null> {
  if (!res.body) return null;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < MAX_RESPONSE_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(Math.min(total, MAX_RESPONSE_BYTES));
  let offset = 0;
  for (const c of chunks) {
    const take = Math.min(c.byteLength, bytes.length - offset);
    bytes.set(c.subarray(0, take), offset);
    offset += take;
    if (offset >= bytes.length) break;
  }
  const text = new TextDecoder()
    .decode(bytes)
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  return text.slice(0, EXCERPT_CHARS) || null;
}

export interface DispatchOptions {
  /** Event name. */
  event: WebhookEvent;
  /** Plain JSON-serializable payload — the dispatcher serializes. */
  payload: Record<string, unknown>;
}

/**
 * Fan out an event to every enabled webhook subscribed to it.
 * Returns the count of webhooks attempted (not delivered — failures
 * still count). Promise resolves once all attempts complete; the
 * caller should await this when it can spare the round-trip, or run
 * it after the response with `background(platform, dispatchEvent(...))`
 * ($lib/server/background), which keeps the retries alive under
 * `waitUntil`. A bare `void dispatchEvent(...)` can be cancelled by the
 * Workers runtime once the response is sent.
 */
export async function dispatchEvent(
  content: ContentProvider,
  opts: DispatchOptions,
): Promise<number> {
  let webhooks: WebhookRecord[];
  try {
    webhooks = await content.listWebhooksByEvent(opts.event);
  } catch {
    return 0;
  }
  if (webhooks.length === 0) return 0;

  const body = JSON.stringify({
    event: opts.event,
    deliveredAt: new Date().toISOString(),
    data: opts.payload,
  });

  // Fan out in parallel — webhooks are independent; one slow receiver
  // shouldn't block others.
  await Promise.all(
    webhooks.map((wh) => deliverOne(content, wh, opts.event, body)),
  );
  return webhooks.length;
}

async function deliverOne(
  content: ContentProvider,
  webhook: WebhookRecord,
  event: WebhookEvent,
  body: string,
): Promise<void> {
  // Re-checked on every delivery: rows stored before validation existed
  // (or edited outside the admin form) must not reach a refused host.
  // Plain http stays allowed here so pre-existing http receivers keep
  // working; the admin form only accepts https for new or edited rows.
  const target = validateWebhookUrl(webhook.url, { allowHttp: true });
  if (!target.ok) {
    try {
      await content.recordWebhookDelivery({
        webhookId: webhook.id,
        event,
        payload: body,
        responseStatus: null,
        responseExcerpt: `Not delivered: ${target.error}`,
        durationMs: 0,
        attempt: 1,
        nextAttemptAt: null,
        ok: false,
      });
    } catch {
      // ignore
    }
    return;
  }

  const signature = await sign(webhook.secret, body);

  for (let attempt = 1; attempt <= MAX_INLINE_ATTEMPTS; attempt++) {
    const t0 = Date.now();
    let responseStatus: number | null = null;
    // Assigned in every code path below; no initializer to satisfy
    // no-useless-assignment.
    let responseExcerpt: string | null;
    let ok = false;
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
      const res = await fetch(target.url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent": "Khaopad-Webhook/1",
          "X-Khaopad-Event": event,
          "X-Khaopad-Signature": `sha256=${signature}`,
          "X-Khaopad-Delivery": crypto.randomUUID(),
        },
        body,
        signal: ctrl.signal,
        // Never follow a redirect: it would carry the signed payload to a
        // URL nobody validated, and the excerpt below would reflect that
        // URL's response into the CMS. A 3xx is a failed delivery.
        redirect: "manual",
      });
      clearTimeout(timer);
      responseStatus = res.status;
      if (res.status >= 300 && res.status < 400) {
        res.body?.cancel().catch(() => {});
        responseExcerpt =
          "Redirect not followed: webhook receivers must answer directly.";
      } else {
        // First bytes of the body for debugging, with memory and
        // bandwidth bounded.
        try {
          responseExcerpt = await readExcerpt(res);
        } catch {
          responseExcerpt = null;
        }
      }
      // Only 2xx counts as delivered.
      ok = res.status >= 200 && res.status < 300;
    } catch (err) {
      responseExcerpt = err instanceof Error ? err.message.slice(0, 256) : null;
    }

    const durationMs = Date.now() - t0;
    const isFinal = ok || attempt === MAX_INLINE_ATTEMPTS;
    const nextAttemptAt = isFinal
      ? null
      : new Date(Date.now() + BACKOFF_MS[attempt - 1]).toISOString();

    // Best-effort write — a missing audit row beats blocking the loop.
    try {
      await content.recordWebhookDelivery({
        webhookId: webhook.id,
        event,
        payload: body,
        responseStatus,
        responseExcerpt,
        durationMs,
        attempt,
        nextAttemptAt,
        ok,
      });
    } catch {
      // ignore
    }

    if (ok) return;
    if (isFinal) return;
    // Sleep then retry.
    await new Promise((r) => setTimeout(r, BACKOFF_MS[attempt - 1]));
  }
}

async function sign(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(body));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
