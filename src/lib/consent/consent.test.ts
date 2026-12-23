import { describe, expect, it } from "vitest";
import {
  CF_BEACON_ID,
  CF_BEACON_SRC,
  CONSENT_COOKIE,
  emptyConsent,
  loadAnalyticsBeacon,
  readConsentCookie,
  serializeConsent,
  type BeaconDocument,
} from "./index";

const record = {
  ts: "2026-01-01T00:00:00.000Z",
  analytics: true,
  marketing: false,
  v: 1,
};

describe("readConsentCookie", () => {
  it("returns the neutral record when there is no cookie", () => {
    expect(readConsentCookie("")).toEqual(emptyConsent());
    expect(readConsentCookie(null)).toEqual(emptyConsent());
    expect(readConsentCookie("other=1")).toEqual(emptyConsent());
  });

  it("reads single- and double-encoded values", () => {
    const once = serializeConsent(record);
    expect(readConsentCookie(`a=1; ${CONSENT_COOKIE}=${once}`)).toEqual(record);
    expect(
      readConsentCookie(`${CONSENT_COOKIE}=${encodeURIComponent(once)}; b=2`),
    ).toEqual(record);
  });

  it("tolerates garbage", () => {
    expect(readConsentCookie(`${CONSENT_COOKIE}=%E0%A4%A`)).toEqual(
      emptyConsent(),
    );
  });
});

describe("loadAnalyticsBeacon", () => {
  function fakeDoc() {
    const appended: Array<Record<string, unknown>> = [];
    const doc: BeaconDocument = {
      getElementById: (id) => appended.find((n) => n.id === id) ?? null,
      createElement: () => {
        const el: Record<string, unknown> & {
          id: string;
          defer: boolean;
          src: string;
          setAttribute(n: string, v: string): void;
        } = {
          id: "",
          defer: false,
          src: "",
          setAttribute(n: string, v: string) {
            el[n] = v;
          },
        };
        return el;
      },
      head: { appendChild: (n) => appended.push(n as Record<string, unknown>) },
    };
    return { doc, appended };
  }

  it("loads only with a token AND analytics consent, once", () => {
    const { doc, appended } = fakeDoc();
    expect(loadAnalyticsBeacon(doc, "", { analytics: true })).toBe(false);
    expect(loadAnalyticsBeacon(doc, "tok", { analytics: false })).toBe(false);
    expect(appended).toHaveLength(0);
    expect(loadAnalyticsBeacon(doc, "tok", { analytics: true })).toBe(true);
    expect(loadAnalyticsBeacon(doc, "tok", { analytics: true })).toBe(false);
    expect(appended).toHaveLength(1);
    expect(appended[0]).toMatchObject({
      id: CF_BEACON_ID,
      src: CF_BEACON_SRC,
      defer: true,
      "data-cf-beacon": JSON.stringify({ token: "tok" }),
    });
  });
});
