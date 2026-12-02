import { describe, expect, it } from "vitest";
import type { MembershipRole, Principal } from "@tenzen/shared";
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
  marketplaceViewer,
  navFor,
  portalSearchOn,
  notificationsHref,
  supportDeniedExit,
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
    expect(notificationsHref("admin", { money: true })).toBeNull();
    expect(notificationsHref(null, { money: true })).toBe("/buyer/notifications");
    expect(notificationsHref("buyer", { money: true })).toBe("/buyer/notifications");
    expect(notificationsHref("supplier", { money: true })).toBe("/supplier/notifications");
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
    // A signed-in buyer owner opens the buyer pages; a visitor's buyer slots go to sign-in first (M3 D4).
    const owner = marketplaceViewer({
      userId: "u",
      staffRoles: [],
      memberships: [{ companyKind: "buyer", companyId: "b1", role: "owner" }],
      twoFactorVerified: false,
    });
    expect(bottomNav({}, owner).map((i) => i.href)).toEqual([
      "/",
      "/search",
      "/buyer/saved",
      "/buyer/support",
      "/buyer/settings/profile",
    ]);
    expect(bottomNav().map((i) => i.href)).toEqual([
      "/",
      "/search",
      "/auth/sign-in?next=%2Fbuyer%2Fsaved",
      "/auth/sign-in?next=%2Fbuyer%2Fsupport",
      "/auth/sign-in?next=%2Fbuyer%2Fsettings%2Fprofile",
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

describe("supplier, admin and support release gates (ADR-007 §8 amendment, M3 D4)", () => {
  const hrefs = (kind: "supplier" | "admin" | "support", g: Parameters<typeof gatedNav>[1]) =>
    gatedNav(SIDEBARS[kind], g).flatMap((x) => x.items.map((i) => i.href));
  // The code defaults after T3-30: M3 on, M4 off, M5 off.
  const shipped = { rfq: true, orders: false, money: false };
  const M3 = {
    supplier: ["/supplier/inquiries", "/supplier/rfqs", "/supplier/quotations"],
    admin: ["/admin/inquiries", "/admin/rfqs", "/admin/quotations"],
    support: [],
  } as const;
  const M4 = {
    supplier: ["/supplier/orders", "/supplier/shipments"],
    admin: ["/admin/orders", "/admin/shipments"],
    support: [],
  } as const;
  const M5 = {
    supplier: ["/supplier/finance", "/supplier/support"],
    admin: ["/admin/disputes", "/admin/finance", "/admin/audit", "/admin/settings/roles"],
    support: ["/support/tickets", "/support/search", "/support/kb"],
  } as const;

  it.each(["supplier", "admin", "support"] as const)(
    "%s: each switch shows only its own entry points",
    (kind) => {
      const off = hrefs(kind, {});
      for (const h of [...M3[kind], ...M4[kind], ...M5[kind]]) expect(off, h).not.toContain(h);
      expect(hrefs(kind, { rfq: true })).toEqual(expect.arrayContaining([...M3[kind]]));
      expect(hrefs(kind, { orders: true })).toEqual(expect.arrayContaining([...M4[kind]]));
      expect(hrefs(kind, { money: true })).toEqual(expect.arrayContaining([...M5[kind]]));
      const now = hrefs(kind, shipped);
      expect(now).toEqual(expect.arrayContaining([...M3[kind]]));
      for (const h of [...M4[kind], ...M5[kind]]) expect(now, h).not.toContain(h);
    },
  );

  it("keeps the built supplier, admin and support links ungated", () => {
    expect(hrefs("supplier", {})).toEqual([
      "/supplier",
      "/supplier/products",
      "/supplier/company",
      "/supplier/verification",
      "/supplier/settings/team",
    ]);
    expect(hrefs("admin", {})).toEqual([
      "/admin",
      "/admin/verification",
      "/admin/moderation",
      "/admin/settings/verification",
      "/admin/users",
      "/admin/suppliers",
      "/admin/categories",
      "/admin/categories/hs-codes",
    ]);
    // The support console keeps only its dashboard until M5; empty groups disappear.
    expect(gatedNav(SIDEBARS.support, shipped).map((g) => g.label)).toEqual(["Overview"]);
    expect(gatedNav(SIDEBARS.admin, shipped).map((g) => g.label)).toEqual([
      "Overview",
      "Trust",
      "Marketplace",
      "Trade",
    ]);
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
    expect(marketplaceGates(null)).toEqual({
      rfq: false,
      orders: false,
      money: false,
      featuredHub: false,
    });
    expect(
      marketplaceGates({ FF_RELEASE_M3_QUOTING: true, FF_FEATURED_SUPPLIERS_HUB: false }),
    ).toEqual({ rfq: true, orders: false, money: false, featuredHub: false });
    expect(marketplaceGates({ FF_RELEASE_M4_ORDERS: true }).orders).toBe(true);
    expect(marketplaceGates({ FF_RELEASE_M5_MONEY_SUPPORT: true }).money).toBe(true);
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

describe("M5 links outside the sidebars (ADR-007 §8 amendment, M3 D4)", () => {
  it("the notification panel's View all (M5 notification centre) shows only while money is on", () => {
    for (const kind of ["buyer", "supplier", null] as const) {
      expect(notificationsHref(kind), String(kind)).toBeNull();
      expect(notificationsHref(kind, { rfq: true, orders: true, money: false })).toBeNull();
    }
    expect(notificationsHref("supplier", { money: true })).toBe("/supplier/notifications");
  });
  it("the Support dashboard denial exits to /help while money is off, else to the ticket queue", () => {
    expect(supportDeniedExit()).toEqual({ href: "/help", label: "Open the Help Center" });
    expect(supportDeniedExit({ rfq: true, money: false }).href).toBe("/help");
    expect(supportDeniedExit({ money: true })).toEqual({
      href: "/support/tickets",
      label: "Go to the ticket queue",
    });
  });
});

describe("supplier sidebar per role (docs/ROLES_AND_PERMISSIONS.md, M3 D4: no item that ends in a denial)", () => {
  const member = (role: MembershipRole): Principal => ({
    userId: "u1",
    staffRoles: [],
    memberships: [{ companyKind: "supplier", companyId: "c1", role }],
    twoFactorVerified: false,
  });
  const labels = (role: MembershipRole, gates: Parameters<typeof gatedNav>[1]) =>
    navFor(gatedNav(SIDEBARS.supplier, gates), member(role)).flatMap((g) =>
      g.items.map((i) => i.label),
    );
  const all = { rfq: true, orders: true, money: true };
  const shipped = { rfq: true, orders: false, money: false };

  it.each([
    [
      "owner",
      [
        "Dashboard",
        "Products",
        "Inquiries",
        "RFQ Marketplace",
        "Quotations",
        "Orders",
        "Shipping",
        "Finance",
        "Profile",
        "Verification",
        "Team",
        "Support",
      ],
    ],
    [
      "manager",
      [
        "Dashboard",
        "Products",
        "Inquiries",
        "RFQ Marketplace",
        "Quotations",
        "Orders",
        "Shipping",
        "Finance",
        "Profile",
        "Verification",
        "Support",
      ],
    ],
    [
      "sales",
      [
        "Dashboard",
        "Products",
        "Inquiries",
        "RFQ Marketplace",
        "Quotations",
        "Orders",
        "Shipping",
        "Profile",
        "Verification",
        "Support",
      ],
    ],
    [
      "logistics",
      [
        "Dashboard",
        "Products",
        "Inquiries",
        "RFQ Marketplace",
        "Orders",
        "Shipping",
        "Profile",
        "Verification",
        "Support",
      ],
    ],
    [
      "finance",
      [
        "Dashboard",
        "Products",
        "Quotations",
        "Orders",
        "Shipping",
        "Finance",
        "Profile",
        "Verification",
        "Support",
      ],
    ],
    [
      "viewer",
      [
        "Dashboard",
        "Products",
        "Inquiries",
        "RFQ Marketplace",
        "Quotations",
        "Orders",
        "Shipping",
        "Profile",
        "Verification",
        "Support",
      ],
    ],
  ] as const)("%s sees exactly the items whose page key the role holds", (role, expected) => {
    expect(labels(role, all)).toEqual(expected);
  });

  it("with the shipped switches, Logistics has no Quotations and Finance no Inquiries / RFQ Marketplace", () => {
    expect(labels("logistics", shipped)).toEqual([
      "Dashboard",
      "Products",
      "Inquiries",
      "RFQ Marketplace",
      "Profile",
      "Verification",
    ]);
    expect(labels("finance", shipped)).toEqual([
      "Dashboard",
      "Products",
      "Quotations",
      "Profile",
      "Verification",
    ]);
    // Groups left empty disappear (Finance role: no Fulfil / Money while M4 / M5 are off).
    expect(
      navFor(gatedNav(SIDEBARS.supplier, shipped), member("finance")).map((g) => g.label),
    ).toEqual(["Overview", "Sell", "Company"]);
  });

  it("every supplier item names the permission key its page guards with", () => {
    for (const it of SIDEBARS.supplier.flatMap((g) => g.items))
      expect(it.requires, it.href).toBeTruthy();
  });

  it("a principal without a supplier membership sees no supplier item", () => {
    const buyerOnly: Principal = {
      userId: "u2",
      staffRoles: [],
      memberships: [{ companyKind: "buyer", companyId: "b1", role: "owner" }],
      twoFactorVerified: false,
    };
    const items = navFor(gatedNav(SIDEBARS.supplier, all), buyerOnly).flatMap((g) => g.items);
    expect(items.map((i) => i.href)).toEqual(["/supplier/support"]); // support.tickets.own is held by every customer role
    expect(navFor(gatedNav(SIDEBARS.supplier, shipped), buyerOnly)).toEqual([]);
  });

  it("Support (F-SUP-08, M5) shows only while money is on; the Help group disappears with it", () => {
    expect(labels("owner", shipped)).not.toContain("Support");
    expect(labels("owner", { ...shipped, money: true })).toContain("Support");
    expect(
      navFor(gatedNav(SIDEBARS.supplier, shipped), member("owner")).map((g) => g.label),
    ).not.toContain("Help");
  });
});

describe("supplier account menu (M3 D4: no visible link returns 404)", () => {
  it("has no Settings link to the unbuilt /supplier/settings/profile, under any switches", () => {
    for (const g of [{}, { rfq: true, orders: true, money: true }]) {
      const hrefs = accountLinks("supplier", g).map((l) => l.href);
      expect(hrefs).not.toContain("/supplier/settings/profile");
      expect(hrefs.every((h) => !h.startsWith("/supplier/settings/"))).toBe(true);
      expect(accountLinks("supplier", g).map((l) => l.label)).not.toContain("Settings");
    }
    expect(accountLinks("supplier").map((l) => l.href)).toEqual([
      "/supplier",
      "/supplier/products",
    ]);
  });
});

describe("marketplace chrome per caller (M3 D4: no visible entry ends in a 404 or a denial)", () => {
  const buyer = (role: "owner" | "manager" | "viewer"): Principal => ({
    userId: "b",
    staffRoles: [],
    memberships: [{ companyKind: "buyer", companyId: "b1", role }],
    twoFactorVerified: false,
  });
  const supplier = (role: MembershipRole): Principal => ({
    userId: "s",
    staffRoles: [],
    memberships: [{ companyKind: "supplier", companyId: "s1", role }],
    twoFactorVerified: false,
  });
  const staff: Principal = {
    userId: "t",
    staffRoles: ["finance"],
    memberships: [],
    twoFactorVerified: true,
  };
  const SUPPLIER_WS = [{ kind: "supplier" as const, homePath: "/supplier", key: "supplier:SUP-1" }];
  const STAFF_WS = [
    { kind: "admin" as const, homePath: "/admin", key: "admin" },
    { kind: "support" as const, homePath: "/help", key: "support" },
  ];
  const shipped = { rfq: true, orders: false, money: false, featuredHub: false };
  const footerHrefs = (v: ReturnType<typeof marketplaceViewer>) =>
    footerColumns(shipped, v).flatMap((c) => c.links.map((l) => l.href));

  it("Post RFQ: visitors (sign-in prompt) and buyers with buyer.rfqs.write only", () => {
    expect(marketplaceViewer(null).postRfq).toBe(true);
    expect(marketplaceViewer(buyer("owner")).postRfq).toBe(true);
    expect(marketplaceViewer(buyer("manager")).postRfq).toBe(true);
    expect(marketplaceViewer(buyer("viewer")).postRfq).toBe(false);
    for (const r of ["owner", "manager", "sales", "logistics", "finance", "viewer"] as const)
      expect(marketplaceViewer(supplier(r)).postRfq, r).toBe(false);
    expect(marketplaceViewer(staff).postRfq).toBe(false);
    // Read-only view-as never posts.
    expect(
      marketplaceViewer({ ...buyer("owner"), impersonation: { readOnly: true } }).postRfq,
    ).toBe(false);
  });

  it("Messages (/buyer/inquiries) only for buyer roles with buyer.inquiries.view", () => {
    expect(marketplaceViewer(null).messages).toBe(false);
    expect(marketplaceViewer(buyer("owner")).messages).toBe(true);
    expect(marketplaceViewer(buyer("viewer")).messages).toBe(true);
    expect(marketplaceViewer(supplier("owner"), SUPPLIER_WS).messages).toBe(false);
    expect(marketplaceViewer(staff, STAFF_WS).messages).toBe(false);
  });

  it("footer: Post an RFQ follows postRfq; Supplier login fits the caller", () => {
    expect(footerHrefs(marketplaceViewer(null))).toEqual(
      expect.arrayContaining(["/rfq/new", "/auth/sign-in?next=/supplier"]),
    );
    const b = footerHrefs(marketplaceViewer(buyer("owner")));
    expect(b).toContain("/rfq/new");
    expect(b).toContain("/onboarding/supplier");
    expect(b).not.toContain("/auth/sign-in?next=/supplier");
    expect(footerHrefs(marketplaceViewer(buyer("viewer")))).not.toContain("/rfq/new");
    const s = footerHrefs(marketplaceViewer(supplier("sales"), SUPPLIER_WS));
    expect(s).toContain("/supplier");
    expect(s).not.toContain("/rfq/new");
    const t = footerHrefs(marketplaceViewer(staff, STAFF_WS));
    expect(t).not.toContain("/rfq/new");
    expect(t).not.toContain("/onboarding/supplier");
    expect(t).not.toContain("/auth/sign-in?next=/supplier");
  });

  it("bottom nav: non-buyers get no buyer slot; Account opens their own workspace", () => {
    const all = { rfq: true, orders: true };
    for (const gates of [shipped, all, {}]) {
      const s = bottomNav(gates, marketplaceViewer(supplier("logistics"), SUPPLIER_WS));
      expect(s.map((i) => i.href)).toEqual(["/", "/search", "/supplier"]);
      const t = bottomNav(gates, marketplaceViewer(staff, STAFF_WS));
      expect(t.map((i) => i.href)).toEqual(["/", "/search", "/admin"]);
      for (const i of [...s, ...t]) expect(i.href.startsWith("/buyer"), i.href).toBe(false);
    }
    // The active workspace wins when it is not a buyer one.
    expect(
      bottomNav(shipped, marketplaceViewer(staff, STAFF_WS, "support")).map((i) => i.href),
    ).toContain("/help");
    // Staff before 2FA hold no usable workspace: no Account slot at all.
    expect(bottomNav(shipped, marketplaceViewer(staff, [])).map((i) => i.key)).toEqual([
      "home",
      "search",
    ]);
  });

  it("bottom nav: buyers see RFQs / Support / Account per their keys", () => {
    expect(bottomNav(shipped, marketplaceViewer(buyer("owner"))).map((i) => i.href)).toEqual([
      "/",
      "/search",
      "/buyer/rfqs",
      "/buyer/support",
      "/buyer/settings/profile",
    ]);
    // Viewer reads RFQs (buyer.rfqs.view) but never sees a create entry.
    expect(bottomNav(shipped, marketplaceViewer(buyer("viewer"))).map((i) => i.key)).toContain(
      "rfqs",
    );
  });

  it("support console search (/support/search, M5) shows only while money is on", () => {
    expect(portalSearchOn("support", shipped)).toBe(false);
    expect(portalSearchOn("support", { money: true })).toBe(true);
    for (const k of ["buyer", "supplier", "admin"] as const)
      expect(portalSearchOn(k, {})).toBe(true);
  });
});
