import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadNavCounts, resetNavCountCache } from "./nav-counts";

type Row = { n: number };

/** A D1 stub: answers each prepared COUNT with the next value. */
function fakeDb(
  values: number[],
  opts: { fail?: boolean; delayMs?: number } = {},
) {
  const prepared: string[] = [];
  const db = {
    prepare: (sql: string) => {
      prepared.push(sql);
      return { sql };
    },
    batch: vi.fn(async (stmts: unknown[]) => {
      if (opts.delayMs) await new Promise((r) => setTimeout(r, opts.delayMs));
      if (opts.fail) throw new Error("no such table: shop_orders");
      return stmts.map((_, i) => ({ results: [{ n: values[i] } as Row] }));
    }),
  };
  return { db: db as unknown as D1Database, prepared, batch: db.batch };
}

const user = (role: string) =>
  ({ id: "u", name: "U", email: "u@example.com", role }) as never;

describe("loadNavCounts", () => {
  beforeEach(() => resetNavCountCache());

  it("returns counts by nav href in one batch", async () => {
    const { db, batch, prepared } = fakeDb([3, 1, 2]);
    const counts = await loadNavCounts(db, user("super_admin"), {
      shop: true,
      now: 0,
    });
    expect(counts).toEqual({
      "/admin/comments": 3,
      "/admin/reviews": 1,
      "/admin/shop/orders": 2,
    });
    expect(batch).toHaveBeenCalledTimes(1);
    // Orders to fulfil = paid and unfulfilled, not every open order.
    expect(prepared[2]).toMatch(/financial_status = 'paid'/);
    expect(prepared[2]).toMatch(/fulfillment_status = 'unfulfilled'/);
  });

  it("skips shop queries when the shop is off", async () => {
    const { db, prepared } = fakeDb([4]);
    const counts = await loadNavCounts(db, user("admin"), {
      shop: false,
      now: 0,
    });
    expect(counts).toEqual({ "/admin/comments": 4 });
    expect(prepared).toHaveLength(1);
  });

  it("filters by role before the data leaves the server", async () => {
    const { db } = fakeDb([3, 1, 2]);
    expect(
      await loadNavCounts(db, user("editor"), { shop: true, now: 0 }),
    ).toEqual({ "/admin/comments": 3, "/admin/reviews": 1 });
    expect(
      await loadNavCounts(db, user("author"), { shop: true, now: 0 }),
    ).toEqual({});
  });

  it("omits zero counts", async () => {
    const { db } = fakeDb([0, 0, 0]);
    expect(
      await loadNavCounts(db, user("admin"), { shop: true, now: 0 }),
    ).toEqual({});
  });

  it("caches for 30 s per isolate", async () => {
    const { db, batch } = fakeDb([1, 1, 1]);
    await loadNavCounts(db, user("admin"), { shop: true, now: 0 });
    await loadNavCounts(db, user("admin"), { shop: true, now: 29_000 });
    expect(batch).toHaveBeenCalledTimes(1);
    await loadNavCounts(db, user("admin"), { shop: true, now: 31_000 });
    expect(batch).toHaveBeenCalledTimes(2);
  });

  it("never fails the page: errors and slow queries give no badges", async () => {
    const broken = fakeDb([], { fail: true });
    expect(
      await loadNavCounts(broken.db, user("admin"), { shop: true, now: 0 }),
    ).toEqual({});
    resetNavCountCache();
    const slow = fakeDb([5, 5, 5], { delayMs: 400 });
    expect(
      await loadNavCounts(slow.db, user("admin"), { shop: true, now: 0 }),
    ).toEqual({});
  });

  it("returns nothing without a database or user", async () => {
    expect(
      await loadNavCounts(undefined, user("admin"), { shop: true }),
    ).toEqual({});
    const { db } = fakeDb([1]);
    expect(await loadNavCounts(db, null, { shop: true })).toEqual({});
  });
});
