// Security review M2 L-6: CRON-09 reads at most ALERT_MAX_PAGES pages of CATL-02 per saved search per run.
import { beforeEach, describe, expect, it, vi } from "vitest";

const search = vi.hoisted(() => ({ calls: 0 }));
vi.mock("./catalog/product-search", () => ({
  searchProducts: async (q: { page: number; pageSize: number }) => {
    search.calls += 1;
    // An endless stream of products published "now": every page is full and every item is new.
    const at = new Date("2026-11-29T12:00:00Z").toISOString();
    return { items: Array.from({ length: q.pageSize }, () => ({ publishedAt: at })) };
  },
}));

const { ALERT_MAX_PAGES, countNewMatches } = await import("./saved-search-alerts");

beforeEach(() => {
  search.calls = 0;
});

describe("countNewMatches page cap", () => {
  it("stops after ALERT_MAX_PAGES full pages (count capped at ALERT_MAX_PAGES × 48)", async () => {
    expect(ALERT_MAX_PAGES).toBeLessThanOrEqual(5);
    const n = await countNewMatches(
      { q: "jute" },
      new Date("2026-11-01T00:00:00Z"),
      new Date("2026-11-30T00:00:00Z"),
      async () => ({}) as never,
    );
    expect(search.calls).toBe(ALERT_MAX_PAGES);
    expect(n).toBe(ALERT_MAX_PAGES * 48);
  });
});
