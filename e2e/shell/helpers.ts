import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { DEV_ONLY_PASSWORD } from "../../packages/db/seed/identity";

export {
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  isMobile,
} from "../design-system/helpers";

/** Seed accounts (docs/DATABASE_SCHEMA.md "Seed accounts"). */
export const BUYER_OWNER = "emma.schneider@example.test"; // BUY-2001 owner
export const SUPPLIER_OWNER = "kamal.hossain@example.test"; // SUP-1001 owner

/** Staging seeds with SEED_USER_PASSWORD; local/test runs use the documented dev-only constant. */
const seedPassword = () => process.env.SEED_USER_PASSWORD || DEV_ONLY_PASSWORD;

/** Signs in through Better Auth's email endpoint; the session cookie lands in the page's browser context. */
export async function signIn(page: Page, email: string): Promise<void> {
  const res = await page.request.post("/api/auth/sign-in/email", {
    data: { email, password: seedPassword() },
  });
  expect(res.status(), `sign-in for ${email}`).toBe(200);
}

export interface MeWorkspace {
  key: string;
  kind: "buyer" | "supplier" | "admin" | "support";
  label: string;
  roleLabel: string;
  homePath: string;
}

/** ME-01 for the signed-in page context. */
export async function getMe(page: Page): Promise<{
  user: { name: string; email: string };
  workspaces: MeWorkspace[];
  activeWorkspace: string | null;
}> {
  const res = await page.request.get("/api/v1/me");
  expect(res.status()).toBe(200);
  return res.json();
}

export interface CategoryNode {
  id: string;
  slug: string;
  name: string;
  children: CategoryNode[];
}

/** CAT-01 (public). */
export async function getCategories(request: APIRequestContext): Promise<CategoryNode[]> {
  const res = await request.get("/api/v1/categories?depth=2");
  expect(res.status()).toBe(200);
  return ((await res.json()) as { items: CategoryNode[] }).items;
}

/** Waits for the in-page loading state of a panel to settle. */
export async function settled(page: Page, testId: string) {
  await expect(page.getByTestId(testId)).toHaveCount(0);
}

/** The "/" shortcut listener is attached once the app has hydrated (SearchProvider marks <html>). */
export async function searchReady(page: Page) {
  await expect(page.locator("html[data-search-ready]")).toHaveCount(1);
}

/** Client components are interactive once the shell has hydrated (same marker). */
export const hydrated = searchReady;
