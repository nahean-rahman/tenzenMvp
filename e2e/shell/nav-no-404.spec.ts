// M3 D4 / ADR-007 §8 amendment (T3-31): no visible navigation leads to a 404 or to a permission denial. One signed-in
// user per role (guest, buyer owner, buyer viewer, each supplier role, each staff role) opens every shell surface it
// sees at this width: the marketplace header (and its mobile drawer), the footer, the buyer bottom nav, each of its
// workspaces' top bar, sidebar (the drawer below 768 px) and top-bar search, the avatar menu and the notification
// panel. Every target is then loaded; it fails on a 404 status, the in-shell 404 page, a 5xx, or a
// "You don't have access" page ("no button that leads to a denial", D4).
//
// Buyer and supplier roles use the seeded accounts (docs/DATABASE_SCHEMA.md "Seed accounts"). Staff use a fixture
// account per role with the same single staff role, enrolled in 2FA through the real endpoints (the seeded staff
// accounts have no TOTP secret, and enrolling them would change the seed other suites sign in with).
//
// M4 (T4-37, ADR-007 §8 M4 amendment, CTO D11): the M4 switch ships on (T4-36), so each role must also SEE the
// six M4 nav targets its permissions allow (buyer Orders + Shipments, supplier Orders + Shipping, admin Orders +
// Shipments) and they must render.
//
// M5 (T5-19, ADR-007 §8 M5 amendment, CTO D1): the M5 release switch ships on (removed in T6-00), so each role must also SEE every M5
// nav target its permissions allow (buyer Invoices + Notifications; supplier Finance, Payment history, Invoices,
// Support, Notifications, Settings; admin Disputes, Finance and its sub-pages, Payments & FX, Audit logs, Settings;
// support Tickets, New ticket, SLA, Customer lookup, Knowledge base, Team & settings, Disputes) and they must
// render. This replaces the M4-era assertion "no visible link to an M5 page": the expected behaviour changed by D1, the
// check was not loosened (every target is still loaded and must not 404 or deny).
import { expect, test, type Locator, type Page } from "@playwright/test";
import { consoleAccessFor, roleGrants, type PermissionKey, type RoleCode, type StaffRole } from "@tenzen/shared";
import { isolateClient } from "../auth/helpers";
import { enrolledStaffSession, releaseStaffFixtures } from "../auth/staff-api";
import { NEEDS_STAFF_FIXTURE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { BUYER_OWNER, SUPPLIER_OWNER, getMe, hydrated, isMobile, signIn } from "./helpers";

type Who =
  | { label: string; guest: true }
  | { label: string; seed: string; role: RoleCode; footer?: boolean }
  | { label: string; staff: StaffRole };

const PEOPLE: Who[] = [
  { label: "guest", guest: true },
  { label: "buyer owner", seed: BUYER_OWNER, role: "buyer.owner", footer: true },
  { label: "buyer viewer", seed: "lena.fischer@example.test", role: "buyer.viewer" },
  { label: "supplier owner", seed: SUPPLIER_OWNER, role: "supplier.owner" },
  { label: "supplier manager", seed: "nabila.sultana@example.test", role: "supplier.manager" },
  { label: "supplier sales", seed: "tariq.aziz@example.test", role: "supplier.sales" },
  { label: "supplier logistics", seed: "shafiq.ullah@example.test", role: "supplier.logistics" },
  { label: "supplier finance", seed: "rehana.parvin@example.test", role: "supplier.finance" },
  { label: "supplier viewer", seed: "mizanur.rahman@example.test", role: "supplier.viewer" },
  { label: "staff super_admin", staff: "super_admin" },
  { label: "staff verification", staff: "verification" },
  { label: "staff moderator", staff: "moderator" },
  { label: "staff operations", staff: "operations" },
  { label: "staff finance", staff: "finance" },
  { label: "staff disputes", staff: "disputes" },
  { label: "staff support", staff: "support" },
];

/**
 * The six M4 nav targets (ADR-007 §8 M4 amendment) and the permission that shows each one (nav-config `requires`;
 * the buyer sidebar items show for every buyer role, which all hold the view keys). Admin items need the admin console.
 */
const M4_NAV: { path: string; kind: "buyer" | "supplier" | "staff"; key: PermissionKey }[] = [
  { path: "/buyer/orders", kind: "buyer", key: "buyer.orders.view" },
  { path: "/buyer/shipments", kind: "buyer", key: "buyer.shipments.view" },
  { path: "/supplier/orders", kind: "supplier", key: "supplier.orders.view" },
  { path: "/supplier/shipments", kind: "supplier", key: "supplier.shipments.view" },
  { path: "/admin/orders", kind: "staff", key: "admin.orders.view" },
  { path: "/admin/shipments", kind: "staff", key: "admin.shipments.view" },
];

/**
 * The M5 nav targets (T5-19, ADR-007 §8 M5 amendment) and the key(s) that show each one (nav-config `requires`, any of
 * them). `console` says which staff console holds the item: admin items need the admin console, support items the
 * support console (every staff role holds it, `consoleAccessFor`). Every customer role holds `account.profile.manage`.
 */
const M5_NAV: {
  path: string;
  kind: "buyer" | "supplier" | "staff";
  keys: PermissionKey[];
  console?: "admin" | "support";
}[] = [
  { path: "/buyer/invoices", kind: "buyer", keys: ["buyer.finance.view"] },
  { path: "/buyer/notifications", kind: "buyer", keys: ["account.profile.manage"] },
  { path: "/supplier/finance", kind: "supplier", keys: ["supplier.finance.view"] },
  { path: "/supplier/finance/payouts", kind: "supplier", keys: ["supplier.finance.view"] },
  { path: "/supplier/finance/invoices", kind: "supplier", keys: ["supplier.finance.view"] },
  { path: "/supplier/support", kind: "supplier", keys: ["support.tickets.own"] },
  { path: "/supplier/notifications", kind: "supplier", keys: ["account.profile.manage"] },
  { path: "/supplier/settings/profile", kind: "supplier", keys: ["account.profile.manage"] },
  { path: "/admin/disputes", kind: "staff", keys: ["admin.disputes.view"], console: "admin" },
  { path: "/admin/finance", kind: "staff", keys: ["admin.finance.view"], console: "admin" },
  { path: "/admin/finance/invoices", kind: "staff", keys: ["admin.finance.view"], console: "admin" },
  { path: "/admin/finance/settlements", kind: "staff", keys: ["admin.finance.view"], console: "admin" },
  { path: "/admin/finance/exceptions", kind: "staff", keys: ["admin.finance.view"], console: "admin" },
  { path: "/admin/settings/currency", kind: "staff", keys: ["admin.settings.fx_rates"], console: "admin" },
  { path: "/admin/audit", kind: "staff", keys: ["admin.audit.view"], console: "admin" },
  {
    path: "/admin/settings",
    kind: "staff",
    keys: [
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
    ],
    console: "admin",
  },
  { path: "/support/tickets", kind: "staff", keys: ["support.tickets.view"], console: "support" },
  { path: "/support/tickets/new", kind: "staff", keys: ["support.tickets.manage"], console: "support" },
  { path: "/support/sla", kind: "staff", keys: ["support.dashboard.view"], console: "support" },
  { path: "/support/search", kind: "staff", keys: ["support.lookup"], console: "support" },
  { path: "/support/kb", kind: "staff", keys: ["support.kb.view"], console: "support" },
  { path: "/support/settings", kind: "staff", keys: ["support.settings.manage"], console: "support" },
];

const roleOf = (who: Exclude<Who, { guest: true }>): RoleCode => ("staff" in who ? `staff.${who.staff}` : who.role);

/**
 * Whether this person holds the Admin console: the role key plus BR-ACC-13 (B-46, FF_SUPPORT_NO_ADMIN_CONSOLE, approved
 * D-31, on outside production): a support-only agent holds no Admin console, so no Admin nav target may show for it.
 */
function holdsAdminConsole(who: Exclude<Who, { guest: true }>): boolean {
  const role = roleOf(who);
  if (!roleGrants(role, "console.admin.access")) return false;
  return "staff" in who ? consoleAccessFor([who.staff], { supportNoAdminConsole: true }).admin : true;
}

/** The M4 nav targets this person's own role must see. */
function expectedM4(who: Who): string[] {
  if ("guest" in who) return [];
  const role = roleOf(who);
  const kind = role.split(".")[0];
  return M4_NAV.filter(
    (t) =>
      t.kind === kind &&
      roleGrants(role, t.key) &&
      (t.kind !== "staff" || holdsAdminConsole(who)),
  ).map((t) => t.path);
}

/** The M5 nav targets this person's own role must see (T5-19). */
function expectedM5(who: Who): string[] {
  if ("guest" in who) return [];
  const role = roleOf(who);
  const kind = role.split(".")[0];
  return M5_NAV.filter(
    (t) =>
      t.kind === kind &&
      t.keys.some((k) => roleGrants(role, k)) &&
      (t.console !== "admin" || holdsAdminConsole(who)),
  ).map((t) => t.path);
}

/** Where each target was seen (surface names), keyed by path + query. */
type Targets = Map<string, Set<string>>;

function add(targets: Targets, page: Page, href: string | null, from: string) {
  if (!href) return;
  const u = new URL(href, page.url());
  if (u.origin !== new URL(page.url()).origin) return; // external
  if (!/^https?:$/.test(u.protocol)) return;
  const key = `${u.pathname}${u.search}`;
  if (!targets.has(key)) targets.set(key, new Set());
  targets.get(key)!.add(from);
}

/** The hrefs of the links in `scope` that are rendered (visible) at this width. */
async function visibleHrefs(scope: Locator): Promise<string[]> {
  if ((await scope.count()) === 0) return [];
  return scope
    .first()
    .locator("a[href]")
    .evaluateAll((els) =>
      els
        .filter((e) =>
          (e as HTMLElement).checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
        )
        .map((e) => e.getAttribute("href") ?? ""),
    );
}

async function collectLinks(page: Page, targets: Targets, scope: Locator, from: string) {
  for (const h of await visibleHrefs(scope)) add(targets, page, h, from);
}

/** Avatar menu entries are menu items that navigate with the router: click each one and record where it lands. */
async function collectAccountMenu(page: Page, targets: Targets, surface: string, from: string) {
  const trigger = page.getByTestId("account-menu-trigger");
  if (!(await trigger.isVisible())) return;
  await trigger.click();
  const menu = page.getByTestId("account-menu");
  await expect(menu).toBeVisible();
  const names = (
    await menu
      .getByRole("menuitem")
      .and(page.locator(':not([data-testid="workspace-option"]):not([data-testid="sign-out"])'))
      .allInnerTexts()
  )
    .map((t) => t.trim())
    .filter(Boolean);
  await page.keyboard.press("Escape");
  for (const name of names) {
    await page.goto(surface);
    await hydrated(page);
    await page.getByTestId("account-menu-trigger").click();
    const before = page.url();
    await page.getByTestId("account-menu").getByRole("menuitem", { name, exact: true }).click();
    // An item for the page already open does not navigate; the surface itself is checked anyway.
    await page
      .waitForURL((u) => u.toString() !== before, { timeout: 10_000 })
      .catch(() => undefined);
    add(targets, page, page.url(), `${from} avatar menu › ${name}`);
  }
}

async function collectNotifications(page: Page, targets: Targets, from: string) {
  const bell = page.getByTestId("notifications-open").filter({ visible: true });
  if ((await bell.count()) === 0) return;
  await bell.first().click();
  const panel = page.getByRole("dialog", { name: "Notifications" });
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId("notifications-status")).not.toHaveText(/Loading/i);
  await collectLinks(page, targets, panel, `${from} notification panel`);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
}

/** The marketplace shell: header (+ mobile drawer), bottom nav, footer, avatar menu, notification panel. */
async function collectMarketplace(page: Page, targets: Targets, footer: boolean) {
  await page.goto("/");
  await hydrated(page);
  await collectLinks(page, targets, page.getByTestId("marketplace-header"), "marketplace header");
  await collectLinks(page, targets, page.getByTestId("bottom-nav"), "bottom nav");
  if (footer) await collectLinks(page, targets, page.getByTestId("site-footer"), "footer");
  const open = page.getByRole("button", { name: "Open menu" });
  if (await open.isVisible()) {
    await open.click();
    const drawer = page.getByRole("dialog", { name: "Menu" });
    await expect(drawer).toBeVisible();
    await collectLinks(page, targets, drawer, "marketplace drawer");
    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
  }
  await collectNotifications(page, targets, "marketplace");
  await collectAccountMenu(page, targets, "/", "marketplace");
}

/** One workspace's shell: top bar, sidebar or drawer, bottom nav, top-bar search, avatar menu, notification panel. */
async function collectWorkspace(page: Page, targets: Targets, home: string, appLabel: string) {
  const from = appLabel.toLowerCase();
  add(targets, page, home, `${from} home`);
  await page.goto(home);
  await hydrated(page);
  await collectLinks(page, targets, page.getByTestId("portal-topbar"), `${from} top bar`);
  if (isMobile(page)) {
    const open = page.getByTestId("portal-menu-open");
    if (await open.isVisible()) {
      await open.click();
      const drawer = page.getByRole("dialog", { name: `${appLabel} menu` });
      await expect(drawer).toBeVisible();
      await collectLinks(page, targets, drawer, `${from} drawer`);
      await page.keyboard.press("Escape");
      await expect(drawer).toBeHidden();
    }
    await collectLinks(page, targets, page.getByTestId("bottom-nav"), `${from} bottom nav`);
  } else {
    await collectLinks(page, targets, page.getByTestId("portal-sidebar"), `${from} sidebar`);
  }
  // The top-bar search (a field on desktop, an icon + dialog below 768 px) submits to a page of this console.
  const form = page.getByTestId("portal-search").locator("form");
  if ((await form.count()) > 0) {
    const action = await form.getAttribute("action");
    const param = await form.locator('input[type="search"]').getAttribute("name");
    if (action && param) add(targets, page, `${action}?${param}=test`, `${from} top-bar search`);
  }
  await collectNotifications(page, targets, from);
  await collectAccountMenu(page, targets, home, from);
}

const APP_LABEL = {
  buyer: "Buyer",
  supplier: "Supplier",
  admin: "Admin",
  support: "Support",
} as const;

/** Loads one target; returns why it is a dead end, or null. */
async function deadEnd(page: Page, path: string): Promise<string | null> {
  const res = await page.goto(path);
  const status = res?.status() ?? 0;
  if (status === 404) return "404 status";
  if (status >= 500) return `${status} status`;
  // Client islands may render the state after hydration; give the page its main heading first.
  await page
    .locator("h1")
    .first()
    .waitFor({ timeout: 15_000 })
    .catch(() => undefined);
  if ((await page.getByTestId("not-found").count()) > 0) return "in-shell 404 page";
  if ((await page.getByRole("heading", { name: "We couldn't find that page" }).count()) > 0)
    return "404 page";
  if ((await page.getByRole("heading", { name: "You don't have access" }).count()) > 0)
    return `permission denied (${new URL(page.url()).pathname})`;
  return null;
}

test.describe("@WF-110 @WF-111 @WF-114 @WF-115 @WF-116 no visible nav link is a dead end (M3 D4, M4 D11, M5 D1)", () => {
  test.afterAll(async () => releaseStaffFixtures());
  for (const who of PEOPLE) {
    test(`@WF-110 ${who.label}: every visible nav target renders (no 404, no denial)`, async ({
      page,
    }) => {
      test.setTimeout(300_000);
      if ("staff" in who) test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
      await isolateClient(page);
      if ("seed" in who) await signIn(page, who.seed);
      if ("staff" in who) await enrolledStaffSession(page, [who.staff], `nav404-${who.staff}`);

      const targets: Targets = new Map();
      await collectMarketplace(page, targets, "guest" in who || ("seed" in who && !!who.footer));
      if (!("guest" in who)) {
        const me = await getMe(page);
        expect(me.workspaces.length, `${who.label} has a workspace`).toBeGreaterThan(0);
        for (const w of me.workspaces)
          await collectWorkspace(page, targets, w.homePath, APP_LABEL[w.kind]);
      }
      expect(targets.size, "links collected").toBeGreaterThan(3);

      // M4 switch on: every M4 nav target this role may use is visible somewhere in its shell.
      const paths = new Set([...targets.keys()].map((k) => k.split("?")[0]!));
      const missing = expectedM4(who).filter((p) => !paths.has(p));
      expect(missing, `${who.label}: M4 nav targets not shown`).toEqual([]);
      // M5 switch on (T5-19, D1): every M5 nav target this role may use is visible somewhere in its shell; each one is
      // loaded below with the other targets and must not 404 or deny.
      const missingM5 = expectedM5(who).filter((p) => !paths.has(p));
      expect(missingM5, `${who.label}: M5 nav targets not shown`).toEqual([]);

      const problems: string[] = [];
      for (const [path, from] of targets) {
        const why = await deadEnd(page, path);
        if (why) problems.push(`${path} ← ${[...from].join(", ")}: ${why}`);
      }
      test.info().annotations.push({
        type: "nav targets",
        description: [...targets.keys()].sort().join(" "),
      });
      expect(problems, `${who.label}: visible nav that dead-ends`).toEqual([]);
    });
  }
});
