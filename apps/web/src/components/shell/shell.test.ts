import { describe, expect, it } from "vitest";
import type { MembershipRole, Principal } from "@tenzen/shared";
import { formatUntil, safeInternalPath, timeAgo } from "./format";
import {
  SIDEBARS,
  accountLinks,
  activeHref,
  bottomNav,
  footerColumns,
  kindOfPath,
  marketplaceGates,
  marketplaceViewer,
  navFor,
  portalSearchOn,
  notificationsHref,
  SUPPORT_DENIED_EXIT,
  type NavGroup,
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
    expect(notificationsHref("admin")).toBeNull();
    expect(notificationsHref("support")).toBeNull();
    expect(notificationsHref(null)).toBe("/buyer/notifications");
    expect(notificationsHref("buyer")).toBe("/buyer/notifications");
    expect(notificationsHref("supplier")).toBe("/supplier/notifications");
  });
});

/** Every href of a sidebar (no release gate is left: T5-00 removed M3/M4, T6-00 removed M5). */
const allHrefs = (groups: readonly NavGroup[]) => groups.flatMap((g) => g.items.map((i) => i.href));

describe("M3 / M4 / M5 entry points are unconditional (T5-00, M5 scope §9 D1; T6-00; was: release gates D2, review UX-6)", () => {
  // The M3 quoting and M4 orders release switches were removed in T5-00 (C5-5), the M5 money and support switch in
  // T6-00. These assertions replace the "hidden while the switch is off" checks: every shell link is present.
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
  it("the buyer sidebar links to inquiries, RFQs, quotations, orders, shipments, invoices and notifications", () => {
    expect(allHrefs(SIDEBARS.buyer)).toEqual([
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
    // The M3 / M4 entry points (T5-00) are all there, in order, alongside the M5 ones.
    expect(allHrefs(SIDEBARS.buyer).filter((h) => BUYER.includes(h))).toEqual(BUYER);
    expect(SIDEBARS.buyer.map((g) => g.label)).toEqual(["Overview", "Sourcing", "Orders", "Saved", "Account"]);
    // Invoices needs buyer.finance.view (BR-FIN-20): a buyer viewer keeps it, a principal without it does not.
    const viewer: Principal = {
      userId: "v",
      staffRoles: [],
      memberships: [{ companyKind: "buyer", companyId: "b1", role: "viewer" }],
      twoFactorVerified: false,
    };
    const items = allHrefs(navFor(SIDEBARS.buyer, viewer));
    expect(items).toContain("/buyer/invoices");
    expect(items).toContain("/buyer/notifications");
    const sales: Principal = { ...viewer, memberships: [{ companyKind: "buyer", companyId: "b1", role: "sales" }] };
    expect(allHrefs(navFor(SIDEBARS.buyer, sales))).not.toContain("/buyer/invoices");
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

describe("supplier, admin and support entry points (ADR-007 §8; M3/M4 switches removed in T5-00, M5 in T6-00)", () => {
  const hrefs = (kind: "supplier" | "admin" | "support") => allHrefs(SIDEBARS[kind]);
  // Before T6-00 these sidebars were narrowed by the M5 release switch (on since T5-19); the switch is gone, so every
  // M3, M4 and M5 entry point is part of the sidebar itself.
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

  it.each(["supplier", "admin", "support"] as const)("%s: M3, M4 and M5 entry points always show", (kind) => {
    expect(hrefs(kind)).toEqual(expect.arrayContaining([...M3[kind], ...M4[kind], ...M5[kind]]));
  });

  it("lists every supplier, admin and support link, in order", () => {
    expect(hrefs("supplier")).toEqual([
      "/supplier",
      "/supplier/products",
      "/supplier/inquiries",
      "/supplier/rfqs",
      "/supplier/quotations",
      "/supplier/orders",
      "/supplier/shipments",
      "/supplier/finance",
      "/supplier/finance/payouts",
      "/supplier/finance/invoices",
      "/supplier/company",
      "/supplier/verification",
      "/supplier/settings/team",
      "/supplier/support",
      "/supplier/notifications",
      "/supplier/settings/profile",
    ]);
    // Exact and ordered (SF-1): every admin entry point, M5 ones included, in sidebar order.
    expect(hrefs("admin")).toEqual([
      "/admin",
      "/admin/verification",
      "/admin/moderation",
      "/admin/settings/verification",
      "/admin/disputes",
      "/admin/users",
      "/admin/suppliers",
      "/admin/categories",
      "/admin/categories/hs-codes",
      "/admin/inquiries",
      "/admin/rfqs",
      "/admin/quotations",
      "/admin/orders",
      "/admin/shipments",
      "/admin/finance",
      "/admin/finance/invoices",
      "/admin/finance/settlements",
      "/admin/finance/exceptions",
      "/admin/settings/currency",
      "/admin/audit",
      "/admin/settings",
    ]);
    expect(hrefs("support")).toEqual(["/support", ...M5.support]);
  });

  it("every console group shows (T5-19, D1; unconditional since T6-00)", () => {
    expect(SIDEBARS.support.map((g) => g.label)).toEqual(["Overview", "Work", "Lookup", "Knowledge", "Settings"]);
    expect(SIDEBARS.admin.map((g) => g.label)).toEqual([
      "Overview",
      "Trust",
      "Marketplace",
      "Trade",
      "Operations",
      "Finance",
      "System",
    ]);
    expect(SIDEBARS.supplier.map((g) => g.label)).toEqual([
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
      allHrefs(navFor(SIDEBARS[kind], staff(role)));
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
    expect(marketplaceGates(null)).toEqual({ featuredHub: false });
    // Leftover keys of the removed M3 quoting / M4 orders (T5-00) and M5 money and support (T6-00) switches are not
    // gates any more: they neither add a gate nor change one.
    const removed = Object.fromEntries(
      ["M3_QUOTING", "M4_ORDERS", "M5_MONEY_SUPPORT"].map((k) => [`FF_RELEASE_${k}`, true]),
    );
    expect(marketplaceGates({ ...removed, FF_FEATURED_SUPPLIERS_HUB: false })).toEqual({ featuredHub: false });
    expect(marketplaceGates({ ...removed, FF_FEATURED_SUPPLIERS_HUB: true })).toEqual({ featuredHub: true });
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

describe("M5 links outside the sidebars (ADR-007 §8 amendment, M3 D4; unconditional since T6-00)", () => {
  it("the notification panel's View all opens the workspace's notification centre; admin and support have none", () => {
    expect(notificationsHref("buyer")).toBe("/buyer/notifications");
    expect(notificationsHref("supplier")).toBe("/supplier/notifications");
    expect(notificationsHref("admin")).toBeNull();
    expect(notificationsHref("support")).toBeNull();
  });
  it("on the marketplace the View all link opens the caller's own centre; staff get none (T5-19, no denial)", () => {
    expect(notificationsHref(null, { buyerAccount: true, supplierMember: true })).toBe("/buyer/notifications");
    expect(notificationsHref(null, { buyerAccount: true, supplierMember: false })).toBe("/buyer/notifications");
    expect(notificationsHref(null, { buyerAccount: false, supplierMember: true })).toBe("/supplier/notifications");
    expect(notificationsHref(null, { buyerAccount: false, supplierMember: false })).toBeNull();
  });
  it("the support top-bar search needs support.lookup (T5-19, no denial)", () => {
    const staff = (role: "support" | "finance" | "super_admin"): Principal => ({
      userId: "s",
      staffRoles: [role],
      memberships: [],
      twoFactorVerified: true,
    });
    expect(portalSearchOn("support", staff("support"))).toBe(true);
    expect(portalSearchOn("support", staff("super_admin"))).toBe(true);
    expect(portalSearchOn("support", staff("finance"))).toBe(false);
    expect(portalSearchOn("admin", staff("finance"))).toBe(true);
  });
  it("the Support dashboard denial exits to the ticket queue (no Help Center fallback since T6-00)", () => {
    expect(SUPPORT_DENIED_EXIT).toEqual({ href: "/support/tickets", label: "Go to the ticket queue" });
  });
});

describe("supplier sidebar per role (docs/ROLES_AND_PERMISSIONS.md, M3 D4: no item that ends in a denial)", () => {
  const member = (role: MembershipRole): Principal => ({
    userId: "u1",
    staffRoles: [],
    memberships: [{ companyKind: "supplier", companyId: "c1", role }],
    twoFactorVerified: false,
  });
  const labels = (role: MembershipRole) =>
    navFor(SIDEBARS.supplier, member(role)).flatMap((g) => g.items.map((i) => i.label));
  // T5-00 (M5 D1) removed the M3 and M4 release gates and T6-00 the M5 one: only the role's keys narrow the sidebar.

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
    expect(labels(role)).toEqual(expected);
  });

  it("Logistics has no Quotations and Finance no Inquiries / RFQ Marketplace; every group a role holds shows", () => {
    // Before T6-00 this pinned the M5-switch-off sidebar; the switch is gone, so the M5 items (Finance, Support,
    // Notifications, Settings) are listed by role keys alone (the per-role table above holds the full lists).
    expect(labels("logistics")).not.toContain("Quotations");
    expect(labels("finance")).not.toContain("Inquiries");
    expect(labels("finance")).not.toContain("RFQ Marketplace");
    expect(navFor(SIDEBARS.supplier, member("finance")).map((g) => g.label)).toEqual([
      "Overview",
      "Sell",
      "Fulfil",
      "Money",
      "Company",
      "Help",
      "Account",
    ]);
    // A role without the finance key has no Money group (groups left empty disappear).
    expect(navFor(SIDEBARS.supplier, member("logistics")).map((g) => g.label)).not.toContain("Money");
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
    const items = navFor(SIDEBARS.supplier, buyerOnly).flatMap((g) => g.items);
    // support.tickets.own and account.profile.manage are held by every customer role; the supplier layout still denies
    // a principal without a supplier membership before the sidebar renders.
    expect(items.map((i) => i.href)).toEqual([
      "/supplier/support",
      "/supplier/notifications",
      "/supplier/settings/profile",
    ]);
    expect(navFor(SIDEBARS.supplier, buyerOnly).map((g) => g.label)).toEqual(["Help", "Account"]);
  });

  it("Support (F-SUP-08, M5) and its Help group always show for supplier roles (unconditional since T6-00)", () => {
    for (const role of ["owner", "manager", "sales", "logistics", "finance", "viewer"] as const) {
      expect(labels(role), role).toContain("Support");
      expect(navFor(SIDEBARS.supplier, member(role)).map((g) => g.label), role).toContain("Help");
    }
  });
});

describe("supplier account menu (M3 D4: no visible link returns 404)", () => {
  it("links Settings to /supplier/settings/profile (T5-19, D1; unconditional since T6-00)", () => {
    // Before T5-19 this asserted no Settings link because /supplier/settings/profile was unbuilt. M5 builds it (D10);
    // the switch that gated it was removed in T6-00, so the link is always listed. Orders is always listed (T5-00).
    expect(accountLinks("supplier")).toEqual([
      { label: "Supplier dashboard", href: "/supplier" },
      { label: "Orders", href: "/supplier/orders" },
      { label: "Products", href: "/supplier/products" },
      { label: "Settings", href: "/supplier/settings/profile" },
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
  // featuredHub stays off here so the footer assertions are unaffected by D-10 (no release gate is left, T6-00).
  const gates = { featuredHub: false };
  const footerHrefs = (v: ReturnType<typeof marketplaceViewer>) =>
    footerColumns(gates, v).flatMap((c) => c.links.map((l) => l.href));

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

  it("support console search (/support/search, M5) shows without a principal (unconditional since T6-00)", () => {
    // Before T6-00 it was hidden while the M5 switch was off; the principal check is pinned above.
    for (const k of ["buyer", "supplier", "admin", "support"] as const) {
      expect(portalSearchOn(k), k).toBe(true);
      expect(portalSearchOn(k, null), k).toBe(true);
    }
  });
});
