import { createHash, randomInt } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";
import { DEV_ONLY_PASSWORD } from "../../packages/db/seed/identity";
import { authPost } from "../remote";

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

type Cookies = Awaited<ReturnType<ReturnType<Page["context"]>["cookies"]>>;

/**
 * Sign-in is rate limited (auth: 10 per minute per client IP; on Vercel every request of a CI run shares the runner's
 * IP), so each seed account signs in ONCE per run and the session cookies are shared by every worker through a file
 * cache (atomic mkdir lock). The cache is keyed to the run (E2E_RUN_ID, set in playwright.config.ts) and its target
 * (throwaway database locally, base URL remotely), so a new run never reuses a stale session.
 */
const AUTH_DIR = path.join(
  process.cwd(),
  "test-results",
  ".auth",
  createHash("sha1")
    .update(process.env.E2E_RUN_ID ?? "")
    .update(process.env.DATABASE_URL ?? process.env.PLAYWRIGHT_BASE_URL ?? "local")
    .digest("hex")
    .slice(0, 12),
);

async function freshSession(email: string): Promise<Cookies> {
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL,
    ...(use.extraHTTPHeaders ? { extraHTTPHeaders: use.extraHTTPHeaders } : {}),
  });
  try {
    // Own client IP per seed sign-in: the auth rate class allows 10 per minute per IP, and a full M0..M2 run signs in
    // more seed accounts than that within a minute (honoured locally; a deployed edge sets its own header).
    const res = await authPost(ctx, "/api/auth/sign-in/email", {
      headers: { "x-forwarded-for": `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}` },
      data: { email, password: seedPassword() },
    });
    expect(res.status(), `sign-in for ${email}`).toBe(200);
    return (await ctx.storageState()).cookies as Cookies;
  } finally {
    await ctx.dispose();
  }
}

async function cachedSession(email: string): Promise<Cookies> {
  const file = path.join(AUTH_DIR, `${email}.json`);
  const lock = `${file}.lock`;
  await mkdir(AUTH_DIR, { recursive: true });
  const read = async () => JSON.parse(await readFile(file, "utf8")) as Cookies;
  try {
    return await read();
  } catch {
    /* not cached yet */
  }
  for (let i = 0; ; i++) {
    try {
      await mkdir(lock);
      break;
    } catch {
      if (i > 300) throw new Error(`sign-in lock for ${email} timed out`);
      await new Promise((r) => setTimeout(r, 100));
      try {
        return await read();
      } catch {
        /* still signing in elsewhere */
      }
    }
  }
  try {
    try {
      return await read();
    } catch {
      const cookies = await freshSession(email);
      await writeFile(file, JSON.stringify(cookies));
      return cookies;
    }
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}

/**
 * Puts a seed account's session into the page's browser context. `fresh` signs in separately (for tests that end
 * the session, so the shared one stays valid).
 */
export async function signIn(page: Page, email: string, opts: { fresh?: boolean } = {}) {
  const cookies = opts.fresh ? await freshSession(email) : await cachedSession(email);
  await page.context().addCookies(cookies);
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
  // Own client IP per call: CAT-01 is in the public-read rate class and parallel tests share one IP otherwise.
  const ip = `10.${1 + Math.floor(Math.random() * 254)}.${Math.floor(Math.random() * 256)}.${1 + Math.floor(Math.random() * 254)}`;
  const res = await request.get("/api/v1/categories?depth=2", { headers: { "x-forwarded-for": ip } });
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

/**
 * Whether a feature flag is on for the deployment under test (CFG-01 `features`). Specs for flag-dependent UI assert
 * the on or the off behaviour accordingly, so they keep passing when a flag is switched (D-31 flag releases).
 */
export async function flagEnabled(page: Page, key: string): Promise<boolean> {
  const res = await page.request.get("/api/v1/config");
  expect(res.status(), "CFG-01").toBe(200);
  const cfg = (await res.json()) as { features?: Record<string, boolean> };
  return cfg.features?.[key] === true;
}
