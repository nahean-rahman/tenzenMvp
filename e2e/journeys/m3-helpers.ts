// Shared helpers for the M3 journeys (T3-35): e2e/journeys/m3-inquiry-quotation.spec.ts and m3-rfq-award.spec.ts.
// Every trade fixture (buyer company, suppliers, products, RFQs, inquiries, quotations, orders) is new and fictional
// (16-letter tokens) in the run's throwaway database; seed rows are only read (RFQ-8821 / RFQ-8822 are never touched).
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext, type APIResponse, type Page } from "@playwright/test";
import { TEST_PASSWORD, db, isolateClient } from "../auth/helpers";
import { REMOTE, authPost } from "../remote";
import { createSupplier, jutebagsCategory } from "../supplier/helpers";

/**
 * Why the M3 journeys skip on a remote (preview / staging) run. They create RFQs, quotations and orders that the
 * test-support reset (TSUP-04) does not remove (orders reference the fixture companies with ON DELETE RESTRICT, so a
 * namespace reset would fail), and the CTO D2 order / audit / notification assertions read the database. Both run in
 * full locally (`pnpm e2e`, throwaway database) and by tests/api.
 */
export const NEEDS_TRADE_FIXTURES =
  "M3 journeys create RFQs, quotations and orders that TSUP-04 cannot remove and assert the order, audit rows and notifications in the database (CTO D2); they run in full locally (pnpm e2e) — remote needs a trade-fixture reset in the test-support API (B-54 / T1-01 follow-up)";

/** The cron routes accept the `now` test clock only with APP_ENV development/test; staging ignores it. */
export const NEEDS_TEST_CLOCK =
  "CRON-02/03 with a controllable clock needs the `now` parameter, which the cron routes honour only with APP_ENV=test/development (never on preview/staging), plus direct DB access; runs locally and in tests/api/cron-trade-expiry.api.test.ts";

/** 16 random lower-case letters: a word no seed row contains. */
export const token = () =>
  Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
export const randomIp = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;

/** The project's origin (the same-origin header writes need), independent of where the page is. */
export const baseOrigin = () =>
  new URL(test.info().project.use.baseURL ?? "http://localhost:3100").origin;

/**
 * Sign-in with the remote 429 policy: remotely every sign-in of a run comes from the runner's IP (auth limit 10 / min),
 * so a 429 waits for its Retry-After and retries, at most three times (the test timeout grows by the wait). Locally the
 * per-call client IP keeps tests apart and a 429 is returned as is (a real finding there).
 */
async function signInPacing(call: () => Promise<APIResponse>): Promise<APIResponse> {
  for (let attempt = 0; ; attempt++) {
    const res = await call();
    if (!REMOTE || res.status() !== 429 || attempt >= 3) return res;
    const waitSec = Math.min(Math.max(Number(res.headers()["retry-after"]) || 60, 1), 61);
    test.info().setTimeout(test.info().timeout + waitSec * 1000 + 5_000);
    await new Promise((r) => setTimeout(r, waitSec * 1000));
  }
}

/** A signed-in API session for a fictional account (own client IP: the auth rate limit is per IP). */
export async function apiSession(email: string): Promise<APIRequestContext> {
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL,
    extraHTTPHeaders: {
      ...(use.extraHTTPHeaders ?? {}),
      "x-forwarded-for": randomIp(),
      origin: baseOrigin(),
    },
  });
  const res = await signInPacing(() =>
    authPost(ctx, "/api/auth/sign-in/email", { data: { email, password: TEST_PASSWORD } }),
  );
  expect(res.status(), `sign-in for ${email}`).toBe(200);
  return ctx;
}

/** Signs `email` in on `page` through the real sign-in endpoint (its own client IP). */
export async function signInOn(page: Page, email: string) {
  await isolateClient(page);
  const res = await signInPacing(() =>
    authPost(page.request, "/api/auth/sign-in/email", {
      headers: { origin: baseOrigin() },
      data: { email, password: TEST_PASSWORD },
    }),
  );
  expect(res.status(), `sign-in for ${email}`).toBe(200);
}

/**
 * A Verified, active fictional supplier whose main category is the seeded Jute Bags leaf, so an RFQ in that leaf
 * "matches" it (RFQ-03 notifies it; WF-046 Matching lists it). Optionally with one approved product in the leaf.
 */
export async function verifiedJuteSupplier(tag: string, withProduct = false) {
  const { sub } = await jutebagsCategory();
  const s = await createSupplier({ tag, level: "verified" });
  await db.supplierCompany.update({
    where: { id: s.companyId },
    data: { mainCategories: [sub.id], exportMarkets: ["EU"] },
  });
  let product: { id: string; publicId: string; name: string; path: string } | null = null;
  if (withProduct) {
    const t = randomUUID().slice(0, 8);
    const p = await db.product.create({
      data: {
        id: randomUUID(),
        supplierId: s.companyId,
        categoryId: sub.id,
        name: `Journey jute tote ${t} (fictional)`,
        slug: `journey-jute-tote-${t}`,
        currency: "USD",
        priceType: "range",
        priceMinMinor: 150n,
        priceMaxMinor: 210n,
        moq: 500,
        unit: "pc",
        stockType: "made_to_order",
        leadTimeDays: 30,
        exportMarkets: ["EU"],
        incoterms: ["FOB"],
        certifications: [],
        status: "approved",
        publishedAt: new Date(),
      },
      select: { id: true, publicId: true, name: true, slug: true },
    });
    product = { id: p.id, publicId: p.publicId, name: p.name, path: `/p/${p.slug}-${p.publicId}` };
  }
  return { ...s, categoryId: sub.id, product };
}

/** The buyer company of a fictional buyer owner. */
export async function buyerCompanyOf(userId: string) {
  const m = await db.membership.findFirstOrThrow({
    where: { userId, companyKind: "buyer" },
    select: { buyerCompany: { select: { id: true, publicId: true, name: true } } },
  });
  return m.buyerCompany!;
}

/** Audit actions written for one entity, oldest first. */
export async function auditActions(entityId: string) {
  return (
    await db.auditLog.findMany({
      where: { entityId },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { action: true },
    })
  ).map((a) => a.action);
}

/** In-app notifications of one type for a user whose title, body or link mentions `needle`. */
export async function noticesFor(userId: string, type: string, needle: string) {
  const rows = await db.notification.findMany({
    where: { userId, type },
    select: { title: true, body: true, link: true, data: true },
  });
  return rows.filter((n) =>
    [n.title, n.body ?? "", n.link ?? "", JSON.stringify(n.data ?? {})].some((s) =>
      s.includes(needle),
    ),
  );
}

/** The quotation composer's id from the URL (`/supplier/quotations/QT-…`). */
export const quotationIdOf = (page: Page) =>
  /\/supplier\/quotations\/(QT-\d+)$/.exec(new URL(page.url()).pathname)?.[1] ?? null;
