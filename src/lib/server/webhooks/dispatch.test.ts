import { afterEach, describe, expect, it, vi } from "vitest";
import { dispatchEvent } from "./index";
import type { ContentProvider, WebhookRecord } from "$lib/server/content/types";

type Delivery = {
  ok: boolean;
  responseStatus: number | null;
  responseExcerpt: string | null;
  attempt: number;
};

function provider(url: string) {
  const deliveries: Delivery[] = [];
  const webhook = {
    id: "wh1",
    label: "t",
    url,
    secret: "s3cret",
    events: ["article.publish"],
    enabled: true,
  } as unknown as WebhookRecord;
  const content = {
    listWebhooksByEvent: async () => [webhook],
    recordWebhookDelivery: async (d: Delivery) => {
      deliveries.push(d);
    },
  } as unknown as ContentProvider;
  return { content, deliveries };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const send = (content: ContentProvider) =>
  dispatchEvent(content, {
    event: "article.publish" as never,
    payload: { id: "a1" },
  });

describe("webhook delivery", () => {
  it("does not follow redirects and counts a 3xx as a failure", async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response("secret body of somewhere else", {
          status: 302,
          headers: { Location: "https://elsewhere.example/" },
        }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { content, deliveries } = provider("https://hooks.example.com/r");

    // Real timers: three attempts with the built-in 250 ms / 1.5 s backoff.
    await send(content);

    expect(fetchMock).toHaveBeenCalled();
    for (const call of fetchMock.mock.calls as unknown as [
      string,
      RequestInit,
    ][]) {
      expect(call[0]).toBe("https://hooks.example.com/r");
      expect(call[1].redirect).toBe("manual");
    }
    expect(deliveries.every((d) => !d.ok)).toBe(true);
    expect(deliveries.at(-1)?.responseStatus).toBe(302);
    expect(deliveries.at(-1)?.responseExcerpt).toMatch(
      /redirect not followed/i,
    );
    expect(
      deliveries.some((d) => d.responseExcerpt?.includes("secret body")),
    ).toBe(false);
  }, 10_000);

  it("records a 2xx as delivered, with a bounded, control-free excerpt", async () => {
    const fetchMock = vi.fn(
      async () => new Response("ok\u0000\u0007" + "x".repeat(10_000)),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { content, deliveries } = provider("https://hooks.example.com/ok");
    await send(content);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(deliveries).toHaveLength(1);
    expect(deliveries[0].ok).toBe(true);
    expect(deliveries[0].responseExcerpt).toHaveLength(256);
    expect(deliveries[0].responseExcerpt?.startsWith("okxx")).toBe(true);
  });

  it("refuses to deliver to a URL that fails validation", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    for (const url of [
      "https://127.0.0.1/x",
      "https://localhost/x",
      "javascript:alert(1)",
    ]) {
      const { content, deliveries } = provider(url);
      await send(content);
      expect(deliveries).toHaveLength(1);
      expect(deliveries[0].ok).toBe(false);
      expect(deliveries[0].responseExcerpt).toMatch(/^Not delivered/);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("still delivers to a pre-existing plain-http receiver", async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const { content, deliveries } = provider("http://hooks.example.com/legacy");
    await send(content);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(deliveries[0].ok).toBe(true);
  });
});
