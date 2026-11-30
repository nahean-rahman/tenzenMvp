import { describe, expect, it } from "vitest";
import { formatUntil, safeInternalPath, timeAgo } from "./format";
import {
  SIDEBARS,
  accountLinks,
  activeHref,
  bottomNav,
  footerColumns,
  gatedNav,
  kindOfPath,
  marketplaceGates,
  notificationsHref,
} from "./nav-config";
import {
  RECENT_MAX,
  addRecent,
  categoriesWithProducts,
  parseRecent,
  searchHref,
} from "./recent-searches";

describe("recent searches", () => {
  it("de-duplicates case-insensitively, newest first, and caps the list", () => {
    expect(addRecent(["leather wallet", "jute"], "Jute")).toEqual(["Jute", "leather wallet"]);
    let l: string[] = [];
    for (let i = 0; i < 12; i++) l = addRecent(l, `q${i}`);
    expect(l).toHaveLength(RECENT_MAX);
    expect(l[0]).toBe("q11");
  });
  it("ignores blank input and corrupt storage", () => {
    expect(addRecent(["a"], "   ")).toEqual(["a"]);
    expect(parseRecent("{nope")).toEqual([]);
    expect(parseRecent('{"a":1}')).toEqual([]);
    expect(parseRecent('["a", 3, ""]')).toEqual(["a"]);
  });
  it("offers only categories that lead to results (UX-11)", () => {
    expect(
      categoriesWithProducts([
        { slug: "jute", productCount: 4 },
        { slug: "empty", productCount: 0 },
      ]).map((c) => c.slug),
    ).toEqual(["jute"]);
  });
  it("builds the /search URL with scope", () => {
    expect(searchHref("/search", " terry towel ", "products")).toBe(
      "/search?q=terry+towel&type=products",
    );
  });
});

describe("nav", () => {
  it("highlights the most specific item only", () => {
    expect(activeHref(SIDEBARS.buyer, "/buyer")).toBe("/buyer");
    expect(activeHref(SIDEBARS.buyer, "/buyer/orders/ORD-24018")).toBe("/buyer/orders");
    expect(activeHref(SIDEBARS.buyer, "/buyer/settings/security")).toBe("/buyer/settings/profile");
    expect(activeHref(SIDEBARS.admin, "/admin/settings/staff")).toBe("/admin/settings/roles");
    expect(activeHref(SIDEBARS.supplier, "/supplier/settings/team")).toBe(
      "/supplier/settings/team",
    );
  });
  it("never offers the buyer portal inside the admin console", () => {
    const labels = Object.values(SIDEBARS.admin).flatMap((g) => g.items.map((i) => i.href));
    expect(labels.some((h) => h.startsWith("/buyer"))).toBe(false);
    expect(accountLinks("admin").every((l) => l.href.startsWith("/admin"))).toBe(true);
  });
  it("maps paths and notification centres", () => {
    expect(kindOfPath("/supplier/products")).toBe("supplier");
    expect(kindOfPath("/search")).toBeNull();
    expect(notificationsHref("admin")).toBeNull();
    expect(notificationsHref(null)).toBe("/buyer/notifications");
  });
});

describe("release gates on shell links (D2, review UX-6)", () => {
  const BUILT_BUYER = [
    "/buyer",
    "/buyer/saved",
    "/buyer/recent",
    "/buyer/settings/profile",
    "/buyer/support",
  ];
  const hrefsOf = (g: Parameters<typeof gatedNav>[1]) =>
    gatedNav(SIDEBARS.buyer, g).flatMap((x) => x.items.map((i) => i.href));
  it("the buyer sidebar links only to built pages while both switches are off", () => {
    expect(hrefsOf({})).toEqual(BUILT_BUYER);
    expect(gatedNav(SIDEBARS.buyer).map((g) => g.label)).toEqual(["Overview", "Saved", "Account"]);
  });
  it("M3 adds inquiries, RFQs and quotations; M4 adds orders and shipments", () => {
    expect(hrefsOf({ rfq: true })).toEqual(
      expect.arrayContaining(["/buyer/inquiries", "/buyer/rfqs", "/buyer/quotations"]),
    );
    expect(hrefsOf({ rfq: true })).not.toContain("/buyer/orders");
    expect(hrefsOf({ orders: true })).toEqual(
      expect.arrayContaining(["/buyer/orders", "/buyer/shipments"]),
    );
    expect(hrefsOf({ orders: true })).not.toContain("/buyer/rfqs");
  });
  it("the bottom nav fills RFQs / Orders slots with Saved / Support until they ship", () => {
    expect(bottomNav().map((i) => i.label)).toEqual([
      "Home",
      "Search",
      "Saved",
      "Support",
      "Account",
    ]);
    expect(bottomNav().map((i) => i.href)).toEqual([
      "/",
      "/search",
      "/buyer/saved",
      "/buyer/support",
      "/buyer/settings/profile",
    ]);
    expect(bottomNav({ rfq: true, orders: true }).map((i) => i.label)).toEqual([
      "Home",
      "Search",
      "RFQs",
      "Orders",
      "Account",
    ]);
  });
  it("the avatar menu hides Orders and RFQs while off", () => {
    expect(accountLinks("buyer").map((l) => l.label)).toEqual([
      "Buyer dashboard",
      "Saved",
      "Settings",
    ]);
    expect(accountLinks("buyer", { rfq: true, orders: true }).map((l) => l.label)).toEqual([
      "Buyer dashboard",
      "Orders",
      "RFQs",
      "Saved",
      "Settings",
    ]);
    expect(accountLinks("supplier").map((l) => l.href)).not.toContain("/supplier/orders");
    expect(accountLinks("supplier", { orders: true }).map((l) => l.href)).toContain(
      "/supplier/orders",
    );
  });
});

describe("footer gates (D2, D-10)", () => {
  const hrefs = (g?: Parameters<typeof footerColumns>[0]) =>
    footerColumns(g).flatMap((c) => c.links.map((l) => l.href));
  it("hides Post an RFQ and Featured suppliers unless their gate is on", () => {
    expect(hrefs()).not.toContain("/rfq/new");
    expect(hrefs()).not.toContain("/suppliers/featured");
    expect(hrefs({ rfq: true })).toContain("/rfq/new");
    expect(hrefs({ featuredHub: true })).toContain("/suppliers/featured");
  });
  it("links Contact to /contact (WF-130)", () => {
    const company = footerColumns().find((c) => c.title === "Company")!;
    expect(company.links.find((l) => l.label === "Contact")?.href).toBe("/contact");
  });
  it("reads the gates from CFG-01 features, off when missing", () => {
    expect(marketplaceGates(null)).toEqual({ rfq: false, orders: false, featuredHub: false });
    expect(
      marketplaceGates({ FF_RELEASE_M3_QUOTING: true, FF_FEATURED_SUPPLIERS_HUB: false }),
    ).toEqual({ rfq: true, orders: false, featuredHub: false });
    expect(marketplaceGates({ FF_RELEASE_M4_ORDERS: true }).orders).toBe(true);
  });
});

describe("format", () => {
  const now = new Date("2026-11-29T12:00:00Z");
  it("formats relative times", () => {
    expect(timeAgo("2026-11-29T11:59:30Z", now)).toBe("Just now");
    expect(timeAgo("2026-11-29T11:58:00Z", now)).toBe("2 mins ago");
    expect(timeAgo("2026-11-29T09:00:00Z", now)).toBe("3 hours ago");
    expect(timeAgo("2026-11-28T09:00:00Z", now)).toBe("Yesterday");
    expect(timeAgo("2026-11-20T09:00:00Z", now)).toBe("20 Nov 2026");
    expect(timeAgo("garbage", now)).toBe("");
  });
  it("only follows same-site paths", () => {
    expect(safeInternalPath("/buyer/orders/ORD-1")).toBe("/buyer/orders/ORD-1");
    expect(safeInternalPath("//evil.example")).toBe("/");
    expect(safeInternalPath("https://evil.example", "/buyer")).toBe("/buyer");
  });
  it("formats the maintenance deadline", () => {
    expect(formatUntil("2026-11-30T02:00:00Z")).toBe("02:00 UTC, 30 Nov 2026");
    expect(formatUntil("x")).toBe("");
  });
});
