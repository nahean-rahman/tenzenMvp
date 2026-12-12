// Fixtures for the M1 admin console journeys (WF-059..061, WF-063..066, WF-090). Every test creates its own fictional
// records in the run's throwaway database (like tests/api/_supplier.ts and _products.ts), so the five viewport
// projects never share or race on seed rows. Remote runs (no DATABASE_URL) skip the tests that use them
// (NEEDS_DB / NEEDS_STAFF_FIXTURE from ../remote.ts).
import { randomUUID } from "node:crypto";
import { expect, test, type Locator, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { createUser, db, isolateClient } from "../auth/helpers";
import { enrolledStaffSession } from "../auth/staff-api";

export { db };

/** A 2FA-verified staff session in the page (own client IP so auth rate limits never couple tests). */
export async function staffPage(page: Page, roles: StaffRole[], tag = roles.join("-")) {
  await isolateClient(page);
  return enrolledStaffSession(page, roles, `adm-${tag}`);
}

/** An active buyer with a buyer company (a target for suspend and read-only impersonation). */
export async function makeBuyer(tag = "buyer") {
  const u = await createUser({ tag: `adm-${tag}`, name: `Buyer ${tag} ${randomUUID().slice(0, 4)} (fictional)`, buyerCompany: true });
  const user = await db.user.findUniqueOrThrow({ where: { id: u.id }, select: { name: true } });
  return { ...u, name: user.name };
}

/** A finished-registration supplier company (verified + active by default) with a verification case. */
export async function makeSupplier(over: { level?: "unverified" | "verified"; name?: string } = {}) {
  const tag = randomUUID().slice(0, 8);
  const verified = (over.level ?? "verified") === "verified";
  const company = await db.supplierCompany.create({
    data: {
      id: randomUUID(),
      legalName: over.name ?? `E2E Supplier ${tag} Ltd (fictional)`,
      slug: `e2e-supplier-${tag}`,
      companyType: "manufacturer",
      status: verified ? "active" : "pending",
      verificationLevel: verified ? "verified" : "unverified",
      division: "Dhaka",
      district: "Gazipur",
      onboardingStep: 3,
      onboardingCompletedAt: new Date(),
    },
  });
  await db.verificationCase.create({
    data: { id: randomUUID(), supplierId: company.id, levelRequested: "verified", status: verified ? "approved" : "not_started" },
  });
  return company;
}

/**
 * A category of the test's own. Hidden by default so it never shows in the public CAT-01 tree (mega menu, WF-112) of
 * a parallel run; the admin tree (ACAT-01) lists hidden categories too.
 */
export async function makeCategory(over: { parentId?: string; name?: string; visibility?: "public" | "hidden" } = {}) {
  const slug = `e2e-cat-${randomUUID().slice(0, 8)}`;
  return db.category.create({
    data: {
      id: randomUUID(),
      name: over.name ?? `E2E Category ${slug.slice(8)}`,
      slug,
      status: "active",
      visibility: over.visibility ?? "hidden",
      parentId: over.parentId ?? null,
      position: 9000,
    },
  });
}

/** A product waiting for moderation (status pending_review) from a fresh verified supplier (in a fresh category by default). */
export async function makePendingProduct(tag = "listing", categoryId?: string) {
  const supplier = await makeSupplier();
  const category = categoryId ? await db.category.findUniqueOrThrow({ where: { id: categoryId } }) : await makeCategory();
  const name = `E2E ${tag} ${randomUUID().slice(0, 6)} Jute Tote (fictional)`;
  const product = await db.product.create({
    data: {
      id: randomUUID(),
      supplierId: supplier.id,
      categoryId: category.id,
      name,
      slug: `e2e-${randomUUID().slice(0, 8)}`,
      description: "<p>Laminated jute tote with cotton handles. Fictional e2e listing.</p>",
      priceType: "range",
      priceMinMinor: 120n,
      priceMaxMinor: 180n,
      currency: "USD",
      moq: 500,
      unit: "Pieces",
      leadTimeDays: 30,
      certifications: [],
      exportMarkets: ["US", "EU"],
      incoterms: ["FOB"],
      status: "pending_review",
    },
  });
  return { product, supplier, category, name };
}

/** Audit rows for an action (BR-GEN-12: every state change writes one). */
export async function auditRows(action: string, where: { entityId?: string; entityPublicId?: string } = {}) {
  return db.auditLog.findMany({ where: { action, ...where }, orderBy: { createdAt: "desc" } });
}

/** Waits until the page's loading skeleton is gone. */
export async function loaded(page: Page) {
  await expect(page.getByTestId("page-loading")).toHaveCount(0, { timeout: 15_000 });
}

/** Hydration marker set by the shell (client handlers attached). */
export async function ready(page: Page) {
  await expect(page.locator("html[data-search-ready]")).toHaveCount(1);
}

export const unique = (prefix: string) => `${prefix} ${randomUUID().slice(0, 6)}`;

/** DataTable renders a table or a card list depending on its own width; only one is visible. First visible match. */
export const shown = (l: Locator) => l.filter({ visible: true }).first();

/** A same-origin API write from the page's session (the app refuses cross-origin writes with origin_mismatch). */
export async function apiPost(page: Page, path: string, data: unknown) {
  const origin = new URL(test.info().project.use.baseURL!).origin;
  const res = await page.request.post(path, { data, headers: { origin } });
  const body = (await res.json().catch(() => null)) as { error?: { details?: { reason?: string } } } | null;
  return { status: res.status(), reason: body?.error?.details?.reason ?? null };
}

/**
 * B-46 (BR-ACC-13, approved D-31, FF_SUPPORT_NO_ADMIN_CONSOLE on): a support-only staff user does not hold the Admin
 * console. Every /admin page renders the shell's console-level Permission Denied (no sidebar, no page content) with
 * the exit to the Support console, where read-only lookups live (/support/search). The API keeps its own permission
 * keys, so callers assert the API status separately.
 */
export async function expectSupportConsoleOnly(page: Page, label = "support") {
  const denied = page.getByTestId("permission-denied");
  await expect(denied, label).toBeVisible();
  await expect(denied.getByRole("heading", { name: "You don't have access" }), label).toBeVisible();
  await expect(denied.getByRole("link", { name: "Go to Support console" }), label).toHaveAttribute("href", "/support");
  await expect(page.getByTestId("portal-sidebar"), label).toHaveCount(0);
  await expect(page.getByTestId("page-permission-denied"), label).toHaveCount(0);
}
