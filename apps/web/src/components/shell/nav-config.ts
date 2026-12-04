import { can, type PermissionKey, type Principal } from "@tenzen/shared";
import type { WorkspaceKind } from "./types";

/** Icon names resolved in icons.tsx (keeps this file free of React so it can be unit tested). */
export type NavIcon =
  | "home"
  | "search"
  | "file-text"
  | "package"
  | "user"
  | "layout"
  | "message"
  | "building"
  | "shield"
  | "check-square"
  | "tags"
  | "users"
  | "truck"
  | "wallet"
  | "scale"
  | "scroll"
  | "settings"
  | "help"
  | "bell"
  | "star"
  | "clock"
  | "book"
  | "ticket"
  | "quote"
  | "factory";

export interface NavItem {
  label: string;
  href: string;
  icon: NavIcon;
  /** Path prefix that marks this item active when it differs from `href` (e.g. all settings tabs). */
  match?: string;
  /**
   * Staff consoles and the supplier portal: the permission key(s) a role needs to see the item (any one of them), per
   * spec 12 and docs/ROLES_AND_PERMISSIONS.md; the same key the target page guards with, so no visible item ends in a
   * denial (M3 D4). Hiding is a courtesy; every page and endpoint still checks on the server.
   */
  requires?: PermissionKey | readonly PermissionKey[];
  /** D2 release switch the item's target ships behind; the item is hidden while it is off (see `gatedNav`). */
  gate?: ReleaseGate;
}
export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const APP_LABEL: Record<WorkspaceKind, string> = {
  buyer: "Buyer",
  supplier: "Supplier",
  admin: "Admin",
  support: "Support",
};

/** Any of these opens the admin Settings area (spec 12 "Settings" row: each role sees its own tab). */
const ADMIN_SETTINGS_KEYS = [
  "admin.settings.roles",
  "admin.settings.notifications",
  "admin.settings.marketplace",
  "admin.settings.fees",
  "admin.settings.fx_rates",
  "admin.settings.orders",
  "admin.settings.verification",
  "admin.settings.categories",
  "admin.settings.system",
  "admin.settings.security",
] as const satisfies readonly PermissionKey[];

/** Sidebar groups per app: spec 03 sections D (supplier), E (admin), F (support); buyer derived from section C routes. */
export const SIDEBARS: Record<WorkspaceKind, NavGroup[]> = {
  buyer: [
    { label: "Overview", items: [{ label: "Dashboard", href: "/buyer", icon: "layout" }] },
    {
      label: "Sourcing",
      items: [
        { label: "Inquiries", href: "/buyer/inquiries", icon: "message" },
        { label: "RFQs", href: "/buyer/rfqs", icon: "file-text" },
        { label: "Quotations", href: "/buyer/quotations", icon: "quote" },
      ],
    },
    {
      label: "Orders",
      items: [
        { label: "Orders", href: "/buyer/orders", icon: "package" },
        { label: "Shipments", href: "/buyer/shipments", icon: "truck" },
        {
          // WF-028 Invoices & Payments (INV-05/06; BR-FIN-20 buyer.finance.view: Owner, Manager, Viewer).
          label: "Invoices",
          href: "/buyer/invoices",
          icon: "wallet",
          requires: "buyer.finance.view",
          gate: "money",
        },
      ],
    },
    {
      label: "Saved",
      items: [
        { label: "Saved", href: "/buyer/saved", icon: "star" },
        { label: "Recently viewed", href: "/buyer/recent", icon: "clock" },
      ],
    },
    {
      label: "Account",
      items: [
        {
          // The notification centre (03 §C, F-NOT-01; M5 scope §9 D10): the caller's own notifications, every buyer
          // role. The header bell panel's "View all" opens the same page (`notificationsHref`).
          label: "Notifications",
          href: "/buyer/notifications",
          icon: "bell",
          gate: "money",
        },
        {
          label: "Settings",
          href: "/buyer/settings/profile",
          icon: "settings",
          match: "/buyer/settings",
        },
        { label: "Support", href: "/buyer/support", icon: "help" },
      ],
    },
  ],
  // Supplier `requires` = the key each page guards with (guardSupplierPage), per supplier role in
  // docs/ROLES_AND_PERMISSIONS.md: e.g. Logistics has no Quotations, Finance no Inquiries / RFQ Marketplace.
  supplier: [
    {
      label: "Overview",
      items: [
        {
          label: "Dashboard",
          href: "/supplier",
          icon: "layout",
          requires: "supplier.company.view",
        },
      ],
    },
    {
      label: "Sell",
      items: [
        {
          label: "Products",
          href: "/supplier/products",
          icon: "package",
          requires: "supplier.products.view",
        },
        {
          label: "Inquiries",
          href: "/supplier/inquiries",
          icon: "message",
          requires: "supplier.inquiries.view",
        },
        {
          label: "RFQ Marketplace",
          href: "/supplier/rfqs",
          icon: "file-text",
          requires: "supplier.rfqs.view",
        },
        {
          label: "Quotations",
          href: "/supplier/quotations",
          icon: "quote",
          requires: "supplier.quotations.view",
        },
      ],
    },
    {
      label: "Fulfil",
      items: [
        {
          label: "Orders",
          href: "/supplier/orders",
          icon: "check-square",
          requires: "supplier.orders.view",
        },
        {
          label: "Shipping",
          href: "/supplier/shipments",
          icon: "truck",
          requires: "supplier.shipments.view",
        },
      ],
    },
    {
      label: "Money",
      items: [
        {
          // WF-053 Finance & Settlements (SFIN-01…03, SFIN-05; BR-FIN-20 supplier.finance.view).
          label: "Finance",
          href: "/supplier/finance",
          icon: "wallet",
          requires: "supplier.finance.view",
          gate: "money",
        },
        {
          // WF-054 Payment History (SFIN-02, SFIN-03; D-03 tracking only).
          label: "Payment history",
          href: "/supplier/finance/payouts",
          icon: "clock",
          requires: "supplier.finance.view",
          gate: "money",
        },
        {
          // Supplier invoices (INV-07, INV-08; WF-053).
          label: "Invoices",
          href: "/supplier/finance/invoices",
          icon: "file-text",
          requires: "supplier.finance.view",
          gate: "money",
        },
      ],
    },
    {
      label: "Company",
      items: [
        {
          label: "Profile",
          href: "/supplier/company",
          icon: "factory",
          requires: "supplier.company.view",
        },
        {
          label: "Verification",
          href: "/supplier/verification",
          icon: "shield",
          requires: "supplier.verification.view",
        },
        {
          label: "Team",
          href: "/supplier/settings/team",
          icon: "users",
          requires: "supplier.team.manage",
        },
      ],
    },
    {
      label: "Help",
      items: [
        {
          // F-SUP-08 supplier support tickets (spec 03 §D, 07 Create ticket; M5 scope §9 D8: reuses RTKT), built in T5-17.
          label: "Support",
          href: "/supplier/support",
          icon: "help",
          requires: "support.tickets.own",
          gate: "money",
        },
      ],
    },
    {
      label: "Account",
      items: [
        {
          // WF-055 notification centre (03 §D; F-NOT-01; M5 scope §9 D10). Every supplier role sees its own
          // notifications (the page needs the supplier workspace only); `account.profile.manage` is held by all of them.
          label: "Notifications",
          href: "/supplier/notifications",
          icon: "bell",
          requires: "account.profile.manage",
          gate: "money",
        },
        {
          // `/supplier/settings/{profile,security,notifications}` (03 §D; F-SUP-09; M5 scope §9 D10). The page guards
          // with `account.profile.manage`; the Owner-only Team tab keeps its own item above (longest prefix wins).
          label: "Settings",
          href: "/supplier/settings/profile",
          icon: "settings",
          match: "/supplier/settings",
          requires: "account.profile.manage",
          gate: "money",
        },
      ],
    },
  ],
  admin: [
    {
      label: "Overview",
      items: [
        { label: "Dashboard", href: "/admin", icon: "layout", requires: "admin.dashboard.view" },
      ],
    },
    {
      label: "Trust",
      items: [
        {
          label: "Verification",
          href: "/admin/verification",
          icon: "shield",
          requires: "admin.verification.view",
        },
        {
          label: "Moderation",
          href: "/admin/moderation",
          icon: "check-square",
          requires: "admin.moderation.view",
        },
        {
          // WF-090 flagging rules editor (FLAG-01..04 need admin.settings.verification).
          label: "Flagging rules",
          href: "/admin/settings/verification",
          icon: "shield",
          requires: "admin.settings.verification",
        },
        {
          label: "Disputes",
          href: "/admin/disputes",
          icon: "scale",
          requires: "admin.disputes.view",
          gate: "money",
        },
      ],
    },
    {
      label: "Marketplace",
      items: [
        { label: "Users", href: "/admin/users", icon: "users", requires: "admin.users.view" },
        {
          label: "Suppliers",
          href: "/admin/suppliers",
          icon: "building",
          requires: "admin.suppliers.view",
        },
        {
          label: "Categories",
          href: "/admin/categories",
          icon: "tags",
          requires: "admin.categories.manage",
        },
        {
          // WF-066 HS code mapping (D-10, FF_HS_CODE_MAPPING; the page shows the switched-off state).
          label: "HS codes",
          href: "/admin/categories/hs-codes",
          icon: "book",
          requires: "admin.categories.manage",
        },
      ],
    },
    {
      label: "Trade",
      items: [
        {
          label: "Inquiries",
          href: "/admin/inquiries",
          icon: "message",
          requires: "admin.trade.view",
        },
        {
          label: "RFQs",
          href: "/admin/rfqs",
          icon: "file-text",
          requires: "admin.trade.view",
        },
        {
          label: "Quotations",
          href: "/admin/quotations",
          icon: "quote",
          requires: "admin.trade.view",
        },
      ],
    },
    {
      label: "Operations",
      items: [
        {
          label: "Orders",
          href: "/admin/orders",
          icon: "package",
          requires: "admin.orders.view",
        },
        {
          label: "Shipments",
          href: "/admin/shipments",
          icon: "truck",
          requires: "admin.shipments.view",
        },
      ],
    },
    {
      label: "Finance",
      items: [
        {
          // WF-099 Finance dashboard; `?tab=operations` is WF-071 Settlement Operations.
          label: "Finance",
          href: "/admin/finance",
          icon: "wallet",
          requires: "admin.finance.view",
          gate: "money",
        },
        {
          // WF-100 Invoices (INV-01).
          label: "Invoices",
          href: "/admin/finance/invoices",
          icon: "file-text",
          requires: "admin.finance.view",
          gate: "money",
        },
        {
          // WF-102 Settlements (STL-01…07).
          label: "Settlements",
          href: "/admin/finance/settlements",
          icon: "check-square",
          requires: "admin.finance.view",
          gate: "money",
        },
        {
          // Finance exceptions (STL-09).
          label: "Exceptions",
          href: "/admin/finance/exceptions",
          icon: "scale",
          requires: "admin.finance.view",
          gate: "money",
        },
        {
          // WF-103 Payment Methods & Currency Rates (FX-02, FX-03).
          label: "Payments & FX",
          href: "/admin/settings/currency",
          icon: "settings",
          requires: "admin.settings.fx_rates",
          gate: "money",
        },
      ],
    },
    {
      label: "System",
      items: [
        {
          label: "Audit logs",
          href: "/admin/audit",
          icon: "scroll",
          requires: "admin.audit.view",
          gate: "money",
        },
        {
          // `/admin/settings` index (F-ADM-33; M5 scope §9 D12): the sections the caller's staff role opens.
          label: "Settings",
          href: "/admin/settings",
          icon: "settings",
          match: "/admin/settings",
          requires: ADMIN_SETTINGS_KEYS,
          gate: "money",
        },
      ],
    },
  ],
  support: [
    {
      label: "Overview",
      items: [
        {
          label: "Dashboard",
          href: "/support",
          icon: "layout",
          requires: "support.dashboard.view",
        },
      ],
    },
    {
      label: "Work",
      items: [
        {
          label: "Tickets",
          href: "/support/tickets",
          icon: "ticket",
          requires: "support.tickets.view",
          gate: "money",
        },
        {
          // Create a ticket on a customer's behalf (TKT-02 staff intake; `support.tickets.manage`).
          label: "New ticket",
          href: "/support/tickets/new",
          icon: "file-text",
          requires: "support.tickets.manage",
          gate: "money",
        },
        {
          // WF-081 SLA dashboard and escalation rules (F-SUPP-06; view `support.dashboard.view`).
          label: "SLA & escalations",
          href: "/support/sla",
          icon: "clock",
          requires: "support.dashboard.view",
          gate: "money",
        },
      ],
    },
    {
      label: "Lookup",
      items: [
        {
          label: "Customer lookup",
          href: "/support/search",
          icon: "search",
          requires: "support.lookup",
          gate: "money",
        },
        {
          // M5 scope §9 D8: Support reaches the dispute list in the Admin console (WF-072, `admin.disputes.view`).
          label: "Dispute cases",
          href: "/admin/disputes",
          icon: "scale",
          requires: "admin.disputes.view",
          gate: "money",
        },
      ],
    },
    {
      label: "Knowledge",
      items: [
        {
          label: "Knowledge base",
          href: "/support/kb",
          icon: "book",
          requires: "support.kb.view",
          gate: "money",
        },
      ],
    },
    {
      label: "Settings",
      items: [
        {
          // WF-084 support team and settings (F-SUPP-08; `support.settings.manage`, Super Admin).
          label: "Team & settings",
          href: "/support/settings",
          icon: "settings",
          requires: "support.settings.manage",
          gate: "money",
        },
      ],
    },
  ],
};

/**
 * D2: drops items whose release switch is off (`gate`), then groups left empty. A missing value hides the item (the
 * caller passes the CFG-01 values, whose code defaults are in `SHIPPED_RELEASES`, packages/shared feature-flags.ts). The header, footer and menu use the same gates (`marketplaceGates`).
 */
export function gatedNav(
  groups: readonly NavGroup[],
  gates: Partial<Record<ReleaseGate, boolean>> = {},
): NavGroup[] {
  return groups
    .map((g) => ({ ...g, items: g.items.filter((it) => !it.gate || gates[it.gate] === true) }))
    .filter((g) => g.items.length > 0);
}

/**
 * The sidebar for one caller: items whose `requires` key the principal does not hold are dropped, and so are groups
 * left empty (spec 12; e.g. Finance staff see no Verification). Items without `requires` always show.
 * Uses the shared `can()` helper, the same one the server enforces with.
 */
export function navFor(groups: readonly NavGroup[], principal: Principal): NavGroup[] {
  const allowed = (it: NavItem) => {
    if (!it.requires) return true;
    const keys: readonly PermissionKey[] =
      typeof it.requires === "string" ? [it.requires] : it.requires;
    return keys.some((k) => can(principal, k));
  };
  return groups
    .map((g) => ({ ...g, items: g.items.filter(allowed) }))
    .filter((g) => g.items.length > 0);
}

/** Where the app-scoped search in the portal top bar sends the query (spec 03 routes). */
export const PORTAL_SEARCH: Record<
  WorkspaceKind,
  {
    action: string;
    param: string;
    placeholder: string;
    scope: string;
    /** Release switch of the results page; the search is hidden while it is off (M3 D4). */
    gate?: ReleaseGate;
    /** Key the results page guards with; the search is hidden for callers without it (M3 D4: no denial). */
    requires?: PermissionKey;
  }
> = {
  buyer: {
    action: "/search",
    param: "q",
    placeholder: "Search products or suppliers",
    scope: "Search Tenzen",
  },
  supplier: {
    action: "/supplier/products",
    param: "q",
    placeholder: "Search your products",
    scope: "Search your products",
  },
  admin: {
    action: "/admin/users",
    param: "q",
    placeholder: "Search users",
    scope: "Search users",
  },
  support: {
    action: "/support/search",
    param: "q",
    placeholder: "Search customers, orders, RFQs, shipments",
    scope: "Search support records",
    // F-SUPP-11 customer lookup `/support/search` is M5 (FF_RELEASE_M5_MONEY_SUPPORT); the page guards with
    // `support.lookup` (Super Admin, Support), so other ticket workers get no search that ends in a denial (T5-19).
    gate: "money",
    requires: "support.lookup",
  },
};

/**
 * Whether the portal top-bar search shows: its results page must be released (no search that submits to a 404) and,
 * when a principal is given, open for it (no search that ends in a denial).
 */
export function portalSearchOn(
  kind: WorkspaceKind,
  gates: Partial<Record<ReleaseGate, boolean>> = {},
  principal?: Principal | null,
): boolean {
  const { gate: g, requires } = PORTAL_SEARCH[kind];
  if (g && gates[g] !== true) return false;
  return !requires || !principal || can(principal, requires);
}

export interface BottomNavItem {
  key: string;
  label: string;
  href: string;
  icon: NavIcon;
}

/**
 * What the marketplace chrome may offer the caller (M3 D4: no visible link ends in a 404 or a denial). Buyer-workspace
 * entries need a buyer membership holding the target page's key (the same shared can() the pages guard with); a
 * visitor keeps the public entries, which prompt sign-in. Hiding is a courtesy; every page still checks on the server.
 */
export interface MarketplaceViewer {
  signedIn: boolean;
  /** "Post RFQ" entry points: visitors (→ /rfq/new sign-in prompt) and buyers with `buyer.rfqs.write`. */
  postRfq: boolean;
  /** Header "Messages" → /buyer/inquiries (`buyer.inquiries.view`). */
  messages: boolean;
  /** /buyer/rfqs (`buyer.rfqs.view`). */
  buyerRfqs: boolean;
  /** /buyer/orders (`buyer.orders.view`). */
  buyerOrders: boolean;
  /** /buyer/settings/profile (`account.profile.manage` in a buyer workspace). */
  buyerAccount: boolean;
  /** Holds a supplier membership (/supplier opens). */
  supplierMember: boolean;
  /** Staff account (holds no supplier registration entry). */
  staff: boolean;
  /** The caller's own workspace home when it is not a buyer (bottom-nav Account), else null. */
  workspaceHome: string | null;
}

export const GUEST_VIEWER: MarketplaceViewer = {
  signedIn: false,
  postRfq: true,
  messages: false,
  buyerRfqs: false,
  buyerOrders: false,
  buyerAccount: false,
  supplierMember: false,
  staff: false,
  workspaceHome: null,
};

export function marketplaceViewer(
  principal: Principal | null,
  workspaces: readonly { kind: WorkspaceKind; homePath: string; key?: string }[] = [],
  activeKey: string | null = null,
): MarketplaceViewer {
  if (!principal) return GUEST_VIEWER;
  const buyer = principal.memberships.some((m) => m.companyKind === "buyer");
  const inBuyer = (k: PermissionKey) => buyer && can(principal, k);
  const own =
    workspaces.find((w) => w.key !== undefined && w.key === activeKey && w.kind !== "buyer") ??
    workspaces.find((w) => w.kind !== "buyer");
  return {
    signedIn: true,
    postRfq: inBuyer("buyer.rfqs.write"),
    messages: inBuyer("buyer.inquiries.view"),
    buyerRfqs: inBuyer("buyer.rfqs.view"),
    buyerOrders: inBuyer("buyer.orders.view"),
    buyerAccount: inBuyer("account.profile.manage"),
    supplierMember: principal.memberships.some((m) => m.companyKind === "supplier"),
    staff: principal.staffRoles.length > 0,
    workspaceHome: own?.homePath ?? null,
  };
}

/** A visitor's link into the buyer workspace goes to sign-in first, with `next`. */
const viaSignIn = (href: string) => `/auth/sign-in?next=${encodeURIComponent(href)}`;

/**
 * Buyer bottom navigation (spec 03 Mobile): Home · Search · RFQs · Orders · Account. RFQs and Orders are unconditional
 * since the M3 and M4 release switches were removed (T5-00, M5 D1). Visitors' buyer slots go to sign-in. Signed-in callers see a buyer
 * slot only when their buyer role holds its page; Account opens a non-buyer's own workspace (M3 D4: no slot ends in
 * the buyer-workspace denial). Hrefs are final.
 */
export function bottomNav(viewer: MarketplaceViewer = GUEST_VIEWER): BottomNavItem[] {
  const slot = (item: BottomNavItem, allowed: boolean): BottomNavItem[] => {
    if (!viewer.signedIn) return [{ ...item, href: viaSignIn(item.href) }];
    return allowed ? [item] : [];
  };
  const account: BottomNavItem[] = !viewer.signedIn
    ? [
        {
          key: "account",
          label: "Account",
          href: viaSignIn("/buyer/settings/profile"),
          icon: "user",
        },
      ]
    : viewer.buyerAccount
      ? [{ key: "account", label: "Account", href: "/buyer/settings/profile", icon: "user" }]
      : viewer.workspaceHome
        ? [{ key: "account", label: "Account", href: viewer.workspaceHome, icon: "user" }]
        : [];
  return [
    { key: "home", label: "Home", href: "/", icon: "home" },
    { key: "search", label: "Search", href: "/search", icon: "search" },
    ...slot({ key: "rfqs", label: "RFQs", href: "/buyer/rfqs", icon: "file-text" }, viewer.buyerRfqs),
    ...slot({ key: "orders", label: "Orders", href: "/buyer/orders", icon: "package" }, viewer.buyerOrders),
    ...account,
  ];
}

/**
 * A footer link that only shows while its gate is on: `featuredHub` = FF_FEATURED_SUPPLIERS_HUB (WF-011, D-10). "Post
 * an RFQ" is ungated since the M3 release switch was removed (T5-00, M5 D1); it still needs `viewer.postRfq`.
 */
export type FooterGate = "featuredHub";
export interface FooterLink {
  label: string;
  href: string;
  gate?: FooterGate;
}

const SUPPLIER_LOGIN = "/auth/sign-in?next=/supplier";

export const FOOTER_COLUMNS: { title: string; links: FooterLink[] }[] = [
  {
    title: "Marketplace",
    links: [
      { label: "Browse products", href: "/search?type=products" },
      { label: "Supplier directory", href: "/suppliers" },
      { label: "Featured suppliers", href: "/suppliers/featured", gate: "featuredHub" },
      { label: "Post an RFQ", href: "/rfq/new" },
      { label: "Categories", href: "/#categories" },
      { label: "Buyer guides", href: "/help" },
    ],
  },
  {
    title: "For Suppliers",
    links: [
      { label: "Sell on Tenzen", href: "/auth/sign-up?type=supplier" },
      { label: "Seller guide", href: "/help" },
      { label: "Supplier login", href: SUPPLIER_LOGIN },
    ],
  },
  {
    title: "Company",
    links: [
      { label: "About", href: "/about" },
      { label: "Careers", href: "/about#careers" },
      { label: "Press", href: "/about#press" },
      { label: "Contact", href: "/contact" },
    ],
  },
  {
    title: "Support",
    links: [
      { label: "Help center", href: "/help" },
      { label: "Dispute resolution", href: "/legal/dispute-resolution" },
      { label: "Report an issue", href: "/help#report" },
    ],
  },
  {
    title: "Policies",
    links: [
      { label: "Terms", href: "/legal/terms" },
      { label: "Privacy", href: "/legal/privacy" },
      { label: "Shipping", href: "/legal/shipping" },
      { label: "Refund & dispute", href: "/legal/refund-dispute" },
      { label: "Prohibited items", href: "/legal/prohibited-items" },
    ],
  },
];

/**
 * The footer columns with gated links removed while their gate is off (every gate defaults to off), adjusted to the
 * caller (M3 D4): "Post an RFQ" only for visitors and buyers with `buyer.rfqs.write`; "Supplier login" opens the
 * dashboard for supplier members, the supplier registration (WF-031, `/onboarding/supplier`) for other signed-in
 * customers, and is hidden for staff (a staff account holds no supplier company).
 */
export function footerColumns(
  gates: Partial<Record<FooterGate, boolean>> = {},
  viewer: MarketplaceViewer = GUEST_VIEWER,
) {
  return FOOTER_COLUMNS.map((col) => ({
    title: col.title,
    links: col.links
      .filter((l) => !l.gate || gates[l.gate] === true)
      .filter((l) => l.href !== "/rfq/new" || viewer.postRfq)
      .flatMap((l): FooterLink[] => {
        if (l.href !== SUPPLIER_LOGIN || !viewer.signedIn) return [l];
        if (viewer.supplierMember) return [{ label: "Supplier dashboard", href: "/supplier" }];
        if (viewer.staff) return [];
        return [{ label: "Register as a supplier", href: "/onboarding/supplier" }];
      }),
  }));
}

/**
 * Release switches (D2; ADR-007 §8 amendment, M3 D4): `money` = FF_RELEASE_M5_MONEY_SUPPORT (M5 finance, disputes,
 * audit, admin settings and support console pages). The M3 quoting and M4 orders gates were removed in T5-00 (M5 scope
 * §9 D1): their inquiry, RFQ, quotation, order and shipment entry points are unconditional.
 */
export type ReleaseGate = "money";

/** Marketplace gates the public shell reads from CFG-01 flags (D2 release switch, D-10 discovery flags). */
export interface MarketplaceGates {
  /** FF_RELEASE_M5_MONEY_SUPPORT: finance, disputes, audit, admin settings and support console pages (M3 D4). */
  money: boolean;
  /** FF_FEATURED_SUPPLIERS_HUB: `/suppliers/featured` (WF-011). */
  featuredHub: boolean;
}

export function marketplaceGates(
  features: Record<string, boolean> | null | undefined,
): MarketplaceGates {
  return {
    money: features?.FF_RELEASE_M5_MONEY_SUPPORT === true,
    featuredHub: features?.FF_FEATURED_SUPPLIERS_HUB === true,
  };
}

/**
 * Exit of the Support dashboard's permission-denied state (staff who work tickets without `support.dashboard.view`).
 * The ticket queue is M5 (FF_RELEASE_M5_MONEY_SUPPORT); while it is off the exit is the Help Center, the same fallback
 * as the support Help link (M3 D4: no link to a page that is not built yet).
 */
export function supportDeniedExit(gates: Partial<Record<ReleaseGate, boolean>> = {}): {
  href: string;
  label: string;
} {
  return gates.money === true
    ? { href: "/support/tickets", label: "Go to the ticket queue" }
    : { href: "/help", label: "Open the Help Center" };
}

/** Trust programmes shown in the footer (WF-116). Names only: partner logos wait for agreements and artwork. */
export const TRUST_BADGES = [
  { label: "Verified Supplier Program", detail: "Document-checked suppliers" },
  { label: "ERC-Verified Exporters", detail: "Export licence on file" },
  { label: "Audited Factories", detail: "Audit report on file" },
  { label: "Dispute Support", detail: "Staff-reviewed cases" },
] as const;

/**
 * Notification centre route per workspace (NTF panel "View all" link); admin and support have none in spec 03. The
 * centres (F-NOT-01) ship with M5, so while FF_RELEASE_M5_MONEY_SUPPORT (`money`) is off there is none (null): the
 * panel stays, without the link (M3 D4: no visible link returns 404). On the marketplace (`kind` null) the link follows
 * the caller (T5-19): a buyer member opens the buyer centre, a supplier-only member the supplier centre, anyone else
 * (staff) none, because each centre needs its own workspace. Without `viewer` the buyer centre is assumed.
 */
export function notificationsHref(
  kind: WorkspaceKind | null,
  gates: Partial<Record<ReleaseGate, boolean>> = {},
  viewer?: Pick<MarketplaceViewer, "buyerAccount" | "supplierMember">,
): string | null {
  if (gates.money !== true) return null;
  if (kind === "supplier") return "/supplier/notifications";
  if (kind === "admin" || kind === "support") return null;
  if (kind === null && viewer) {
    if (viewer.buyerAccount) return "/buyer/notifications";
    return viewer.supplierMember ? "/supplier/notifications" : null;
  }
  return "/buyer/notifications";
}

/** The kind of workspace a pathname belongs to (portal routes), else null (marketplace). */
export function kindOfPath(pathname: string): WorkspaceKind | null {
  const m = /^\/(buyer|supplier|admin|support)(\/|$)/.exec(pathname);
  return m ? (m[1] as WorkspaceKind) : null;
}

/**
 * Items in the avatar menu for a workspace (spec 03: Buyer dashboard, Orders, RFQs, Saved, Settings...). Orders and
 * RFQs are unconditional since the M3 and M4 release switches were removed (T5-00, M5 D1).
 */
export function accountLinks(
  kind: WorkspaceKind,
  gates: Partial<Record<ReleaseGate, boolean>> = {},
): { label: string; href: string }[] {
  switch (kind) {
    case "buyer":
      return [
        { label: "Buyer dashboard", href: "/buyer" },
        { label: "Orders", href: "/buyer/orders" },
        { label: "RFQs", href: "/buyer/rfqs" },
        { label: "Saved", href: "/buyer/saved" },
        { label: "Settings", href: "/buyer/settings/profile" },
      ];
    case "supplier":
      return [
        { label: "Supplier dashboard", href: "/supplier" },
        { label: "Orders", href: "/supplier/orders" },
        { label: "Products", href: "/supplier/products" },
        // "Settings" opens /supplier/settings/profile (03 §D; M5 scope §9 D10), built in M5: shown while `money` is on.
        // Every supplier role holds `account.profile.manage`, the key the page guards with.
        ...(gates.money === true ? [{ label: "Settings", href: "/supplier/settings/profile" }] : []),
      ];
    case "admin":
      return [{ label: "Admin dashboard", href: "/admin" }];
    case "support":
      return [{ label: "Support dashboard", href: "/support" }];
  }
}

/** Active nav item = longest matching prefix, so /buyer/orders/ORD-1 highlights Orders and never Dashboard. Returns its `href`. */
export function activeHref(groups: NavGroup[], pathname: string): string | null {
  let best: { len: number; href: string } | null = null;
  for (const g of groups) {
    for (const it of g.items) {
      const base = it.match ?? it.href.split("?")[0] ?? it.href;
      const root = base.split("/").length <= 2; // "/buyer": only an exact match, never a prefix
      const hit = pathname === base || (!root && pathname.startsWith(`${base}/`));
      if (hit && (!best || base.length > best.len)) best = { len: base.length, href: it.href };
    }
  }
  return best?.href ?? null;
}
