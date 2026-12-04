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
    // T5-19 (D12): Settings opens the /admin/settings index; Payments & FX keeps its own item (longest prefix wins).
    expect(activeHref(SIDEBARS.admin, "/admin/settings/staff")).toBe("/admin/settings");
    expect(activeHref(SIDEBARS.admin, "/admin/settings/currency")).toBe("/admin/settings/currency");
    expect(activeHref(SIDEBARS.admin, "/admin/finance/settlements/STL-1")).toBe("/admin/finance/settlements");
    expect(activeHref(SIDEBARS.supplier, "/supplier/settings/security")).toBe("/supplier/settings/profile");
    expect(activeHref(SIDEBARS.supplier, "/supplier/finance/settlements/STL-1")).toBe("/supplier/finance");
    expect(activeHref(SIDEBARS.support, "/support/tickets/new")).toBe("/support/tickets/new");
    expect(activeHref(SIDEBARS.support, "/support/tickets/TKT-1")).toBe("/support/tickets");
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

describe("M3 / M4 entry points are unconditional (T5-00, M5 scope §9 D1; was: release gates D2, review UX-6)", () => {
  // The M3 quoting and M4 orders release switches were removed (C5-5). These assertions replace the "hidden while the
  // switch is off" checks: with no gate passed at all, every M3 and M4 shell link is present.
  const BUYER = [
    "/buyer",
    "/buyer/inquiries",
    "/buyer/rfqs",
    "/buyer/quotations",
    "/buyer/orders",
    "/buyer/shipments",
    "/buyer/saved",
    "/buyer/recent",
    "/buyer/settings/profile",
    "/buyer/support",
  ];
  const hrefsOf = (g: Parameters<typeof gatedNav>[1]) =>
    gatedNav(SIDEBARS.buyer, g).flatMap((x) => x.items.map((i) => i.href));
  it("the buyer sidebar links to inquiries, RFQs, quotations, orders and shipments with no gate on", () => {
    expect(hrefsOf({})).toEqual(BUYER);
    expect(hrefsOf({ money: false })).toEqual(BUYER);
    expect(gatedNav(SIDEBARS.buyer).map((g) => g.label)).toEqual([
      "Overview",
      "Sourcing",
      "Orders",
      "Saved",
      "Account",
    ]);
  });
  it("the buyer sidebar adds Invoices and Notifications with the shipped M5 switch (T5-19, D1)", () => {
    expect(hrefsOf({ money: true })).toEqual([
      "/buyer",
      "/buyer/inquiries",
      "/buyer/rfqs",
      "/buyer/quotations",
      "/buyer/orders",
      "/buyer/shipments",
      "/buyer/invoices",
      "/buyer/saved",
      "/buyer/recent",
      "/buyer/notifications",
      "/buyer/settings/profile",
      "/buyer/support",
    ]);
    // Invoices needs buyer.finance.view (BR-FIN-20): a buyer viewer keeps it, a principal without it does not.
    const viewer: Principal = {
      userId: "v",
      staffRoles: [],
      memberships: [{ companyKind: "buyer", companyId: "b1", role: "viewer" }],
      twoFactorVerified: false,
    };
    const items = navFor(gatedNav(SIDEBARS.buyer, { money: true }), viewer).flatMap((g) => g.items.map((i) => i.href));
    expect(items).toContain("/buyer/invoices");
    expect(items).toContain("/buyer/notifications");
    const sales: Principal = { ...viewer, memberships: [{ companyKind: "buyer", companyId: "b1", role: "sales" }] };
    expect(
      navFor(gatedNav(SIDEBARS.buyer, { money: true }), sales).flatMap((g) => g.items.map((i) => i.href)),
    ).not.toContain("/buyer/invoices");
  });
  it("the bottom nav always holds RFQs and Orders (spec 03 Mobile)", () => {
    expect(bottomNav().map((i) => i.label)).toEqual(["Home", "Search", "RFQs", "Orders", "Account"]);
    // A signed-in buyer owner opens the buyer pages; a visitor's buyer slots go to sign-in first (M3 D4).
    const owner = marketplaceViewer({
      userId: "u",
      staffRoles: [],
      memberships: [{ companyKind: "buyer", companyId: "b1", role: "owner" }],
      twoFactorVerified: false,
    });
    expect(bottomNav(owner).map((i) => i.href)).toEqual([
      "/",
      "/search",
      "/buyer/rfqs",
      "/buyer/orders",
      "/buyer/settings/profile",
    ]);
    expect(bottomNav().map((i) => i.href)).toEqual([
      "/",
      "/search",
      "/auth/sign-in?next=%2Fbuyer%2Frfqs",
      "/auth/sign-in?next=%2Fbuyer%2Forders",
      "/auth/sign-in?next=%2Fbuyer%2Fsettings%2Fprofile",
    ]);
  });
  it("the avatar menu always lists Orders and RFQs", () => {
    expect(accountLinks("buyer").map((l) => l.label)).toEqual([
      "Buyer dashboard",
      "Orders",
      "RFQs",
      "Saved",
      "Settings",
    ]);
    expect(accountLinks("supplier").map((l) => l.href)).toContain("/supplier/orders");
  });
});

describe("supplier, admin and support release gates (ADR-007 §8 amendment, M3 D4; M3/M4 removed in T5-00)", () => {
  const hrefs = (kind: "supplier" | "admin" | "support", g: Parameters<typeof gatedNav>[1]) =>
    gatedNav(SIDEBARS[kind], g).flatMap((x) => x.items.map((i) => i.href));
  // The code defaults since T5-19 (ADR-007 §8 M5 amendment, D1): M5 on (the only remaining release switch). Before
  // T5-19 this was `{ money: false }` and the M5 items were asserted hidden; the expected behaviour changed by D1.
  const shipped = { money: true };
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
    supplier: [
      "/supplier/finance",
      "/supplier/finance/payouts",
      "/supplier/finance/invoices",
      "/supplier/support",
      "/supplier/notifications",
      "/supplier/settings/profile",
    ],
    admin: [
      "/admin/disputes",
      "/admin/finance",
      "/admin/finance/invoices",
      "/admin/finance/settlements",
      "/admin/finance/exceptions",
      "/admin/settings/currency",
      "/admin/audit",
      "/admin/settings",
    ],
    support: [
      "/support/tickets",
      "/support/tickets/new",
      "/support/sla",
      "/support/search",
      "/admin/disputes",
      "/support/kb",
      "/support/settings",
    ],
  } as const;

  it.each(["supplier", "admin", "support"] as const)(
    "%s: M3 and M4 entry points always show; the M5 switch shows only its own",
    (kind) => {
      const off = hrefs(kind, {});
      expect(off).toEqual(expect.arrayContaining([...M3[kind], ...M4[kind]]));
      for (const h of M5[kind]) expect(off, h).not.toContain(h);
      expect(hrefs(kind, { money: true })).toEqual(
        expect.arrayContaining([...M3[kind], ...M4[kind], ...M5[kind]]),
      );
      // With the shipped switch (T5-19, D1) every M5 entry point is visible as well.
      const now = hrefs(kind, shipped);
      expect(now).toEqual(expect.arrayContaining([...M3[kind], ...M4[kind], ...M5[kind]]));
    },
  );

  it("keeps every built supplier, admin and support link ungated", () => {
    expect(hrefs("supplier", {})).toEqual([
      "/supplier",
      "/supplier/products",
      "/supplier/inquiries",
      "/supplier/rfqs",
      "/supplier/quotations",
      "/supplier/orders",
      "/supplier/shipments",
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
      "/admin/inquiries",
      "/admin/rfqs",
      "/admin/quotations",
      "/admin/orders",
      "/admin/shipments",
    ]);
    // With the M5 switch off the support console keeps only its dashboard; empty groups disappear.
    expect(gatedNav(SIDEBARS.support, {}).map((g) => g.label)).toEqual(["Overview"]);
    expect(gatedNav(SIDEBARS.admin, {}).map((g) => g.label)).toEqual([
      "Overview",
      "Trust",
      "Marketplace",
      "Trade",
      "Operations",
    ]);
  });

  it("with the shipped M5 switch every console group shows (T5-19, D1)", () => {
    expect(hrefs("support", shipped)).toEqual(["/support", ...M5.support]);
    expect(gatedNav(SIDEBARS.support, shipped).map((g) => g.label)).toEqual([
      "Overview",
      "Work",
      "Lookup",
      "Knowledge",
      "Settings",
    ]);
    expect(gatedNav(SIDEBARS.admin, shipped).map((g) => g.label)).toEqual([
      "Overview",
      "Trust",
      "Marketplace",
      "Trade",
      "Operations",
      "Finance",
      "System",
    ]);
    expect(gatedNav(SIDEBARS.supplier, shipped).map((g) => g.label)).toEqual([
      "Overview",
      "Sell",
      "Fulfil",
      "Money",
      "Company",
      "Help",
      "Account",
    ]);
  });

  it("each staff role sees exactly the M5 console items its keys open (spec 12; M5 scope §9 D8, D12)", () => {
    const staff = (role: Principal["staffRoles"][number]): Principal => ({
      userId: "s",
      staffRoles: [role],
      memberships: [],
      twoFactorVerified: true,
    });
    const items = (kind: "admin" | "support", role: Principal["staffRoles"][number]) =>
      navFor(gatedNav(SIDEBARS[kind], shipped), staff(role)).flatMap((g) => g.items.map((i) => i.href));
    expect(items("admin", "finance")).toEqual(
      expect.arrayContaining([
        "/admin/finance",
        "/admin/finance/invoices",
        "/admin/finance/settlements",
        "/admin/finance/exceptions",
        "/admin/settings/currency",
        "/admin/disputes",
      ]),
    );
    expect(items("admin", "operations")).not.toContain("/admin/finance");
    expect(items("admin", "operations")).not.toContain("/admin/settings/currency");
    expect(items("support", "support")).toEqual([
      "/support",
      "/support/tickets",
      "/support/tickets/new",
      "/support/sla",
      "/support/search",
      "/admin/disputes",
      "/support/kb",
    ]);
    expect(items("support", "super_admin")).toEqual(["/support", ...M5.support]);
    // Ticket workers without the dashboard key or lookup: queue and KB only.
    expect(items("support", "disputes")).toEqual(["/support/tickets", "/admin/disputes", "/support/kb"]);
  });
});

describe("footer gates (D-10; Post an RFQ ungated since T5-00, M5 D1)", () => {
  const hrefs = (g?: Parameters<typeof footerColumns>[0]) =>
    footerColumns(g).flatMap((c) => c.links.map((l) => l.href));
  it("always offers Post an RFQ to visitors; hides Featured suppliers unless its gate is on", () => {
    expect(hrefs()).toContain("/rfq/new");
    expect(hrefs()).not.toContain("/suppliers/featured");
    expect(hrefs({ featuredHub: true })).toContain("/suppliers/featured");
  });
  it("links Contact to /contact (WF-130)", () => {
    const company = footerColumns().find((c) => c.title === "Company")!;
    expect(company.links.find((l) => l.label === "Contact")?.href).toBe("/contact");
  });
  it("reads the gates from CFG-01 features, off when missing; removed switches are not gates", () => {
    expect(marketplaceGates(null)).toEqual({ money: false, featuredHub: false });
    // Leftover keys of the removed M3 quoting / M4 orders switches are not gates any more.
    const removed = Object.fromEntries(["M3_QUOTING", "M4_ORDERS"].map((k) => [`FF_RELEASE_${k}`, true]));
    expect(marketplaceGates({ ...removed, FF_FEATURED_SUPPLIERS_HUB: false })).toEqual({
      money: false,
      featuredHub: false,
    });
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
      expect(notificationsHref(kind, { money: false })).toBeNull();
    }
    expect(notificationsHref("supplier", { money: true })).toBe("/supplier/notifications");
  });
  it("on the marketplace the View all link opens the caller's own centre; staff get none (T5-19, no denial)", () => {
    const on = { money: true };
    expect(notificationsHref(null, on, { buyerAccount: true, supplierMember: true })).toBe("/buyer/notifications");
    expect(notificationsHref(null, on, { buyerAccount: false, supplierMember: true })).toBe("/supplier/notifications");
    expect(notificationsHref(null, on, { buyerAccount: false, supplierMember: false })).toBeNull();
    expect(notificationsHref(null, {}, { buyerAccount: true, supplierMember: false })).toBeNull();
  });
  it("the support top-bar search needs support.lookup as well as the switch (T5-19, no denial)", () => {
    const staff = (role: "support" | "finance" | "super_admin"): Principal => ({
      userId: "s",
      staffRoles: [role],
      memberships: [],
      twoFactorVerified: true,
    });
    expect(portalSearchOn("support", { money: true }, staff("support"))).toBe(true);
    expect(portalSearchOn("support", { money: true }, staff("super_admin"))).toBe(true);
    expect(portalSearchOn("support", { money: true }, staff("finance"))).toBe(false);
    expect(portalSearchOn("support", { money: false }, staff("support"))).toBe(false);
    expect(portalSearchOn("admin", { money: true }, staff("finance"))).toBe(true);
  });
  it("the Support dashboard denial exits to /help while money is off, else to the ticket queue", () => {
    expect(supportDeniedExit()).toEqual({ href: "/help", label: "Open the Help Center" });
    expect(supportDeniedExit({ money: false }).href).toBe("/help");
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
  // T5-00 (M5 D1): M3 and M4 entry points are ungated; `money` (M5) is the only release gate left. T5-19 (D1) ships
  // it on, so `shipped` is now `all`; `off` keeps the gate mechanics pinned.
  const all = { money: true };
  const shipped = all;
  const off = { money: false };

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
        "Payment history",
        "Invoices",
        "Profile",
        "Verification",
        "Team",
        "Support",
        "Notifications",
        "Settings",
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
        "Payment history",
        "Invoices",
        "Profile",
        "Verification",
        "Support",
        "Notifications",
        "Settings",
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
        "Notifications",
        "Settings",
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
        "Notifications",
        "Settings",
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
        "Payment history",
        "Invoices",
        "Profile",
        "Verification",
        "Support",
        "Notifications",
        "Settings",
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
        "Notifications",
        "Settings",
      ],
    ],
  ] as const)("%s sees exactly the items whose page key the role holds", (role, expected) => {
    expect(labels(role, all)).toEqual(expected);
  });

  it("with the switch off, Logistics has no Quotations and Finance no Inquiries / RFQ Marketplace", () => {
    // T5-00 (M5 D1): Orders and Shipping are ungated; only the M5 items (Finance, Support, Notifications, Settings)
    // wait for `money`. Since T5-19 the shipped value is on (`all`, pinned above); this pins the off behaviour.
    expect(labels("logistics", off)).toEqual([
      "Dashboard",
      "Products",
      "Inquiries",
      "RFQ Marketplace",
      "Orders",
      "Shipping",
      "Profile",
      "Verification",
    ]);
    expect(labels("finance", off)).toEqual([
      "Dashboard",
      "Products",
      "Quotations",
      "Orders",
      "Shipping",
      "Profile",
      "Verification",
    ]);
    // Groups left empty disappear (Finance role: no Money, Help or Account group while M5 is off).
    expect(
      navFor(gatedNav(SIDEBARS.supplier, off), member("finance")).map((g) => g.label),
    ).toEqual(["Overview", "Sell", "Fulfil", "Company"]);
    // With the shipped switch (T5-19, D1) they are back.
    expect(
      navFor(gatedNav(SIDEBARS.supplier, shipped), member("finance")).map((g) => g.label),
    ).toEqual(["Overview", "Sell", "Fulfil", "Money", "Company", "Help", "Account"]);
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
    // support.tickets.own and account.profile.manage are held by every customer role; the supplier layout still denies
    // a principal without a supplier membership before the sidebar renders.
    expect(items.map((i) => i.href)).toEqual([
      "/supplier/support",
      "/supplier/notifications",
      "/supplier/settings/profile",
    ]);
    expect(navFor(gatedNav(SIDEBARS.supplier, off), buyerOnly)).toEqual([]);
  });

  it("Support (F-SUP-08, M5) shows only while money is on; the Help group disappears with it", () => {
    expect(labels("owner", off)).not.toContain("Support");
    expect(labels("owner", shipped)).toContain("Support");
    expect(
      navFor(gatedNav(SIDEBARS.supplier, off), member("owner")).map((g) => g.label),
    ).not.toContain("Help");
  });
});

describe("supplier account menu (M3 D4: no visible link returns 404)", () => {
  it("links Settings to /supplier/settings/profile once M5 ships it (T5-19, D1); none while money is off", () => {
    // Before T5-19 this asserted no Settings link because /supplier/settings/profile was unbuilt. M5 builds it (D10)
    // and ships the switch on, so the expected behaviour changed by D1. Orders is always listed (T5-00).
    expect(accountLinks("supplier", { money: true })).toEqual([
      { label: "Supplier dashboard", href: "/supplier" },
      { label: "Orders", href: "/supplier/orders" },
      { label: "Products", href: "/supplier/products" },
      { label: "Settings", href: "/supplier/settings/profile" },
    ]);
    const off = accountLinks("supplier").map((l) => l.href);
    expect(off.every((h) => !h.startsWith("/supplier/settings/"))).toBe(true);
    expect(off).toEqual(["/supplier", "/supplier/orders", "/supplier/products"]);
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
  // T5-19 (D1): the M5 switch ships on; featuredHub stays off here so the footer assertions are unaffected by D-10.
  const shipped = { money: true, featuredHub: false };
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
    const s = bottomNav(marketplaceViewer(supplier("logistics"), SUPPLIER_WS));
    expect(s.map((i) => i.href)).toEqual(["/", "/search", "/supplier"]);
    const t = bottomNav(marketplaceViewer(staff, STAFF_WS));
    expect(t.map((i) => i.href)).toEqual(["/", "/search", "/admin"]);
    for (const i of [...s, ...t]) expect(i.href.startsWith("/buyer"), i.href).toBe(false);
    // The active workspace wins when it is not a buyer one.
    expect(
      bottomNav(marketplaceViewer(staff, STAFF_WS, "support")).map((i) => i.href),
    ).toContain("/help");
    // Staff before 2FA hold no usable workspace: no Account slot at all.
    expect(bottomNav(marketplaceViewer(staff, [])).map((i) => i.key)).toEqual([
      "home",
      "search",
    ]);
  });

  it("bottom nav: buyers see RFQs / Orders / Account per their keys", () => {
    expect(bottomNav(marketplaceViewer(buyer("owner"))).map((i) => i.href)).toEqual([
      "/",
      "/search",
      "/buyer/rfqs",
      "/buyer/orders",
      "/buyer/settings/profile",
    ]);
    // Viewer reads RFQs (buyer.rfqs.view) but never sees a create entry.
    expect(bottomNav(marketplaceViewer(buyer("viewer"))).map((i) => i.key)).toContain(
      "rfqs",
    );
  });

  it("support console search (/support/search, M5) shows only while money is on", () => {
    // Shown with the shipped switch (T5-19, D1); hidden while it is off.
    expect(portalSearchOn("support", shipped)).toBe(true);
    expect(portalSearchOn("support", { money: false })).toBe(false);
    for (const k of ["buyer", "supplier", "admin"] as const)
      expect(portalSearchOn(k, {})).toBe(true);
  });
});
