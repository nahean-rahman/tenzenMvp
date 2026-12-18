// Routes of the Supplier Portal, Admin & Operations Console and Support Console audited at 375-430 px
// (docs/MOBILE_AUDIT_PORTALS.md). A static route is visited as is. A detail route (dynamic segment) is found on the
// page of `from` (another route key): the first link whose href matches `match`, so the spec follows whatever records
// the database holds (seed data locally and on dev) instead of hard-coded ids.
import type { Page } from "@playwright/test";

export type Console = "supplier" | "admin" | "support";

export interface MobileRoute {
  key: string;
  console: Console;
  /** Static path, or undefined for a route found through `from` + `match`. */
  path?: string;
  /** Route keys whose pages are searched in order for the first matching link. */
  from?: string[];
  match?: RegExp;
}

const s = (key: string, path: string): MobileRoute => ({ key, console: "supplier", path });
const a = (key: string, path: string): MobileRoute => ({ key, console: "admin", path });
const t = (key: string, path: string): MobileRoute => ({ key, console: "support", path });
const d = (c: Console, key: string, from: string | string[], match: RegExp): MobileRoute => ({
  key,
  console: c,
  from: Array.isArray(from) ? from : [from],
  match,
});

const ID = "[^/?#]+";

export const PORTAL_ROUTES: MobileRoute[] = [
  // Supplier Portal (seed supplier owner, SUP-1001)
  s("supplier-home", "/supplier"),
  s("supplier-company", "/supplier/company"),
  s("supplier-products", "/supplier/products"),
  s("supplier-products-new", "/supplier/products/new"),
  s("supplier-products-import", "/supplier/products/import"),
  d("supplier", "supplier-product", "supplier-products", new RegExp(`^/supplier/products/(?!new|import)${ID}$`)),
  d("supplier", "supplier-product-edit", "supplier-product", new RegExp(`^/supplier/products/${ID}/edit$`)),
  s("supplier-inquiries", "/supplier/inquiries"),
  d("supplier", "supplier-inquiry", "supplier-inquiries", new RegExp(`^/supplier/inquiries/${ID}$`)),
  s("supplier-rfqs", "/supplier/rfqs"),
  s("supplier-rfqs-saved", "/supplier/rfqs/saved"),
  s("supplier-rfqs-all", "/supplier/rfqs?view=all"),
  d("supplier", "supplier-rfq", ["supplier-rfqs", "supplier-rfqs-all"], new RegExp(`^/supplier/rfqs/(?!saved)${ID}$`)),
  s("supplier-quotations", "/supplier/quotations"),
  d("supplier", "supplier-quotation", "supplier-quotations", new RegExp(`^/supplier/quotations/(?!new)${ID}$`)),
  d("supplier", "supplier-quotation-new", "supplier-rfq", /^\/supplier\/quotations\/new\?/),
  s("supplier-orders", "/supplier/orders"),
  d("supplier", "supplier-order", "supplier-orders", new RegExp(`^/supplier/orders/${ID}$`)),
  s("supplier-shipments", "/supplier/shipments"),
  d("supplier", "supplier-shipment", ["supplier-shipments", "supplier-order"], new RegExp(`^/supplier/shipments/${ID}$`)),
  s("supplier-finance", "/supplier/finance"),
  s("supplier-invoices", "/supplier/finance/invoices"),
  s("supplier-payouts", "/supplier/finance/payouts"),
  s("supplier-settlements", "/supplier/finance/settlements"),
  d("supplier", "supplier-settlement", ["supplier-settlements", "supplier-finance"], new RegExp(`^/supplier/finance/settlements/${ID}$`)),
  s("supplier-notifications", "/supplier/notifications"),
  s("supplier-settings", "/supplier/settings"),
  s("supplier-settings-profile", "/supplier/settings/profile"),
  s("supplier-settings-security", "/supplier/settings/security"),
  s("supplier-settings-team", "/supplier/settings/team"),
  s("supplier-settings-notifications", "/supplier/settings/notifications"),
  s("supplier-support", "/supplier/support"),
  s("supplier-support-new", "/supplier/support/new"),
  d("supplier", "supplier-ticket", "supplier-support", new RegExp(`^/supplier/support/(?!new)${ID}$`)),
  s("supplier-verification", "/supplier/verification"),
  s("supplier-verification-resubmit", "/supplier/verification/resubmit"),

  // Admin & Operations Console (Super Admin)
  a("admin-home", "/admin"),
  a("admin-users", "/admin/users"),
  d("admin", "admin-user", "admin-users", new RegExp(`^/admin/users/${ID}$`)),
  a("admin-suppliers", "/admin/suppliers"),
  a("admin-verification", "/admin/verification"),
  a("admin-verification-audit", "/admin/verification/audit"),
  d("admin", "admin-verification-case", "admin-verification", new RegExp(`^/admin/verification/(?!audit)${ID}$`)),
  d("admin", "admin-verification-review", "admin-verification-case", new RegExp(`^/admin/verification/${ID}/review$`)),
  a("admin-moderation", "/admin/moderation"),
  d("admin", "admin-moderation-item", "admin-moderation", new RegExp(`^/admin/moderation/${ID}$`)),
  a("admin-categories", "/admin/categories"),
  a("admin-hs-codes", "/admin/categories/hs-codes"),
  a("admin-inquiries", "/admin/inquiries"),
  d("admin", "admin-inquiry", "admin-inquiries", new RegExp(`^/admin/inquiries/${ID}$`)),
  a("admin-rfqs", "/admin/rfqs"),
  d("admin", "admin-rfq", "admin-rfqs", new RegExp(`^/admin/rfqs/${ID}$`)),
  a("admin-quotations", "/admin/quotations"),
  d("admin", "admin-quotation", "admin-quotations", new RegExp(`^/admin/quotations/${ID}$`)),
  a("admin-orders", "/admin/orders"),
  a("admin-orders-lifecycle", "/admin/orders/lifecycle"),
  d("admin", "admin-order", "admin-orders", new RegExp(`^/admin/orders/(?!lifecycle)${ID}$`)),
  a("admin-shipments", "/admin/shipments"),
  d("admin", "admin-shipment", "admin-shipments", new RegExp(`^/admin/shipments/${ID}$`)),
  a("admin-finance", "/admin/finance"),
  a("admin-finance-exceptions", "/admin/finance/exceptions"),
  a("admin-invoices", "/admin/finance/invoices"),
  d("admin", "admin-invoice", "admin-invoices", new RegExp(`^/admin/finance/invoices/${ID}$`)),
  a("admin-settlements", "/admin/finance/settlements"),
  d("admin", "admin-settlement", "admin-settlements", new RegExp(`^/admin/finance/settlements/${ID}$`)),
  a("admin-disputes", "/admin/disputes"),
  d("admin", "admin-dispute", "admin-disputes", new RegExp(`^/admin/disputes/${ID}$`)),
  a("admin-audit", "/admin/audit"),
  a("admin-settings", "/admin/settings"),
  a("admin-settings-marketplace", "/admin/settings/marketplace"),
  a("admin-settings-orders", "/admin/settings/orders"),
  a("admin-settings-currency", "/admin/settings/currency"),
  a("admin-settings-verification", "/admin/settings/verification"),
  a("admin-settings-notifications", "/admin/settings/notifications"),
  a("admin-settings-roles", "/admin/settings/roles"),
  a("admin-settings-security", "/admin/settings/security"),
  a("admin-settings-system", "/admin/settings/system"),

  // Support Console (Support agent)
  t("support-home", "/support"),
  t("support-tickets", "/support/tickets"),
  t("support-tickets-new", "/support/tickets/new"),
  d("support", "support-ticket", "support-tickets", new RegExp(`^/support/tickets/(?!new)${ID}$`)),
  t("support-search", "/support/search"),
  t("support-sla", "/support/sla"),
  t("support-kb", "/support/kb"),
  t("support-kb-new", "/support/kb/new"),
  d("support", "support-kb-article", "support-kb", new RegExp(`^/support/kb/(?!new)${ID}$`)),
  t("support-settings", "/support/settings"),
];

export const routeByKey = new Map(PORTAL_ROUTES.map((r) => [r.key, r]));

/** First same-origin link on the page whose path (+ query) matches. */
export async function findLink(page: Page, match: RegExp): Promise<string | null> {
  const hrefs = await page.locator("a[href]").evaluateAll((els) =>
    els.map((el) => {
      const u = new URL((el as HTMLAnchorElement).href);
      return u.origin === location.origin ? u.pathname + u.search : "";
    }),
  );
  return hrefs.find((h) => match.test(h)) ?? null;
}

/** Waits for the console page to settle: the shell has hydrated and no loading panel remains. */
export async function settle(page: Page) {
  await page.locator("html[data-search-ready]").waitFor({ state: "attached", timeout: 60_000 }).catch(() => {});
  await page.waitForLoadState("networkidle").catch(() => {});
  await page
    .locator('[aria-busy="true"]')
    .first()
    .waitFor({ state: "detached", timeout: 15_000 })
    .catch(() => {});
}

const resolved = new Map<string, string | null>();

/** The path to visit for a route (per worker cache): static, or the first matching link on a `from` page. */
export async function resolveRoute(page: Page, key: string): Promise<string | null> {
  if (resolved.has(key)) return resolved.get(key)!;
  const r = routeByKey.get(key);
  if (!r) throw new Error(`unknown route ${key}`);
  let path: string | null = r.path ?? null;
  for (const from of path ? [] : (r.from ?? [])) {
    const fromPath = await resolveRoute(page, from);
    if (!fromPath) continue;
    await page.goto(fromPath);
    await settle(page);
    // Lists render their rows after a client fetch: poll a while before concluding that the page has no record.
    for (let i = 0; i < 60 && !path; i++) {
      path = await findLink(page, r.match!);
      if (!path) await page.waitForTimeout(500);
    }
    if (path) break;
  }
  resolved.set(key, path);
  return path;
}
