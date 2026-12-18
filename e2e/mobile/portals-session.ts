// Sessions for e2e/mobile/portals.mobile.spec.ts: the seed supplier owner (password sign-in, shared cache) and one
// 2FA-verified staff member per console and worker (Super Admin for /admin, Support for /support), created once and
// reused by every route test of the worker, so a full route sweep does not create a staff user per page.
import type { Browser, BrowserContextOptions, Page } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import { enrolledStaffSession } from "../auth/staff-api";
import { SUPPLIER_OWNER, signIn } from "../shell/helpers";
import type { Console } from "./portals-routes";

type State = Awaited<ReturnType<Awaited<ReturnType<Browser["newContext"]>>["storageState"]>>;
const states = new Map<Console, State>();

async function capture(browser: Browser, opts: BrowserContextOptions, consoleKind: Console): Promise<State> {
  const ctx = await browser.newContext(opts);
  try {
    const page = await ctx.newPage();
    if (consoleKind === "supplier") await signIn(page, SUPPLIER_OWNER);
    else {
      await isolateClient(page);
      await enrolledStaffSession(page, consoleKind === "admin" ? ["super_admin"] : ["support"], `mobile-${consoleKind}`);
    }
    return await ctx.storageState();
  } finally {
    await ctx.close();
  }
}

/** Puts the console's session (created on first use in this worker) into the page's context. */
export async function consoleSession(page: Page, browser: Browser, opts: BrowserContextOptions, kind: Console) {
  let state = states.get(kind);
  if (!state) {
    state = await capture(browser, opts, kind);
    states.set(kind, state);
  }
  await page.context().addCookies(state.cookies);
}
