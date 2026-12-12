// QA T3-33 gap-fill for WF-067 admin trade monitoring (spec 06 §8, spec 10, ROLES admin.trade.view/flag/manage,
// CTO D6). The T3-29 spec covers the journeys and the role matrix on the RFQ detail; this file adds:
//   1. The role matrix on the inquiry and quotation details (Super Admin / Operations: flag + manage; Moderator: flag
//      only; Verification / Disputes / Support: read only), and Finance denied on the inquiry and quotation pages and
//      on every ATRD list/detail read (403).
//   2. Spec 10 states: the loading skeleton of the three lists and three details, the detail error with its reference
//      and Try Again, not found for an unknown id, and the filtered-empty state of the RFQ and quotation lists.
// Every fixture is new and fictional (16-letter tokens) in the run's throwaway database.
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { TEST_PASSWORD, createUser } from "../auth/helpers";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { NEEDS_STAFF_FIXTURE, REMOTE, authPost } from "../remote";
import { createSupplier } from "../supplier/helpers";
import { db, expectSupportConsoleOnly, loaded, ready, shown, staffPage } from "./fixtures";

test.beforeEach(() => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
});

const token = () => Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const ip = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;

async function apiSession(email: string): Promise<APIRequestContext> {
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL,
    extraHTTPHeaders: { ...(use.extraHTTPHeaders ?? {}), "x-forwarded-for": ip(), origin: new URL(use.baseURL!).origin },
  });
  const res = await authPost(ctx, "/api/auth/sign-in/email", { data: { email, password: TEST_PASSWORD } });
  expect(res.status(), `sign-in for ${email}`).toBe(200);
  return ctx;
}

/** A fictional buyer, a Verified supplier, a published RFQ with a submitted quotation and an inquiry. */
async function trade() {
  const tok = token();
  const tag = `qa33t-${tok.slice(0, 6)}`;
  const buyerUser = await createUser({ tag, name: "Lena Fischer (fictional)", buyerCompany: true });
  const buyer = await apiSession(buyerUser.email);
  const cat = await db.category.findFirstOrThrow({
    where: { status: "active", visibility: "public", parentId: null },
    orderBy: { position: "asc" },
  });
  const created = await buyer.post("/api/v1/buyer/rfqs", {
    headers: { "idempotency-key": randomUUID() },
    data: {
      title: `Jute tote bags ${tok} (fictional)`,
      categoryId: cat.id,
      description: "<p>Natural jute tote bags, 40 x 35 cm (fictional).</p>",
      quantity: 2000,
      unit: "pcs",
      targetUnitPrice: { amountMinor: 150, currency: "USD" },
      destinationCountry: "DE",
      destinationPort: "Hamburg",
      incoterm: "FOB",
    },
  });
  expect(created.status(), await created.text()).toBe(201);
  const rfq = ((await created.json()) as { id: string }).id;
  const pub = await buyer.post(`/api/v1/buyer/rfqs/${rfq}/publish`, { data: {} });
  expect(pub.status(), await pub.text()).toBe(200);

  const s = await createSupplier({ tag, level: "verified" });
  const supplier = await apiSession(s.owner.email);
  const inq = await buyer.post("/api/v1/buyer/inquiries", {
    data: { supplierId: s.publicId, message: `Please quote ${tok} jute shopping bags (fictional).` },
  });
  expect(inq.status(), await inq.text()).toBe(201);
  const inquiry = ((await inq.json()) as { id: string }).id;
  const c = await supplier.post("/api/v1/supplier/quotations", {
    headers: { "idempotency-key": randomUUID() },
    data: { rfqId: rfq, unitPrice: { amountMinor: 145, currency: "USD" }, moq: 500, leadTimeDays: 30 },
  });
  expect(c.status(), await c.text()).toBe(201);
  const quotation = ((await c.json()) as { id: string }).id;
  const sub = await supplier.post(`/api/v1/supplier/quotations/${quotation}/submit`, { data: {} });
  expect(sub.status(), await sub.text()).toBe(200);
  await supplier.dispose();
  await buyer.dispose();
  return { tok, rfq, inquiry, quotation };
}

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

async function rolePage(browser: Browser, roles: StaffRole[]) {
  const use = test.info().project.use;
  const ctx = await browser.newContext({
    baseURL: use.baseURL,
    viewport: use.viewport ?? null,
    extraHTTPHeaders: use.extraHTTPHeaders ?? {},
  });
  const page = await ctx.newPage();
  await staffPage(page, roles, `${roles.join("-")}-${randomUUID().slice(0, 4)}`);
  return page;
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await ready(page);
  await loaded(page);
}

test.describe("@WF-067 trade monitoring roles and states (T3-33)", () => {
  test("@WF-067 role matrix on the inquiry and quotation details; Finance denied on every trade page and read", async ({
    browser,
  }) => {
    test.setTimeout(300_000);
    const t = await trade();
    const matrix: { role: StaffRole; flag: boolean; manage: boolean }[] = [
      { role: "super_admin", flag: true, manage: true },
      { role: "operations", flag: true, manage: true },
      { role: "moderator", flag: true, manage: false },
      { role: "verification", flag: false, manage: false },
      { role: "disputes", flag: false, manage: false },
    ];
    for (const e of matrix) {
      const page = await rolePage(browser, [e.role]);
      for (const [kind, id] of [
        ["inquiry", t.inquiry],
        ["quotation", t.quotation],
      ] as const) {
        const path = kind === "inquiry" ? `/admin/inquiries/${id}` : `/admin/quotations/${id}`;
        await open(page, path);
        const label = `${e.role} ${kind}`;
        await expect(page.getByTestId(`trade-detail-${kind}`), label).toBeVisible();
        await expect(page.getByTestId("trade-flag"), `${label} flag`).toHaveCount(e.flag ? 1 : 0);
        await expect(page.getByTestId("assign-panel"), `${label} assign`).toHaveCount(e.manage ? 1 : 0);
        await expect(page.getByTestId("note-add"), `${label} note`).toHaveCount(e.manage ? 1 : 0);
        if (kind === "inquiry") {
          await expect(page.getByTestId("suspend-buyer"), `${label} suspend`).toHaveCount(e.manage ? 1 : 0);
        }
        // FF_TRADE_ESCALATION on (B-75 approved D-31): Escalate Case for the roles that manage trade (ATRD-08);
        // FF_TRADE_HOLD stays off, so there is never a Release.
        await expect(page.getByTestId("escalate"), label).toHaveCount(e.manage ? 1 : 0);
        await expect(page.getByTestId("release-held"), label).toHaveCount(0);
      }
      await page.context().close();
    }

    // B-46 (approved D-31, FF_SUPPORT_NO_ADMIN_CONSOLE): a support-only user holds no Admin console, so the trade
    // details are denied by the shell (support reads trade records through /support/search instead).
    const sup = await rolePage(browser, ["support"]);
    for (const path of [`/admin/inquiries/${t.inquiry}`, `/admin/quotations/${t.quotation}`]) {
      await sup.goto(path);
      await ready(sup);
      await expectSupportConsoleOnly(sup, path);
      await expect(sup.getByTestId("trade-detail-inquiry")).toHaveCount(0);
      await expect(sup.getByTestId("trade-detail-quotation")).toHaveCount(0);
    }
    await sup.context().close();

    const fin = await rolePage(browser, ["finance"]);
    for (const path of [`/admin/inquiries/${t.inquiry}`, `/admin/quotations/${t.quotation}`]) {
      await fin.goto(path);
      await expect(fin.getByTestId("page-permission-denied"), path).toBeVisible();
      await expect(fin.getByTestId("trade-detail-inquiry")).toHaveCount(0);
      await expect(fin.getByTestId("trade-detail-quotation")).toHaveCount(0);
    }
    await checkPage(fin);
    for (const api of [
      "/api/v1/admin/inquiries",
      "/api/v1/admin/quotations",
      `/api/v1/admin/inquiries/${t.inquiry}`,
      `/api/v1/admin/rfqs/${t.rfq}`,
      `/api/v1/admin/quotations/${t.quotation}`,
    ]) {
      expect((await fin.request.get(api)).status(), api).toBe(403);
    }
    await fin.context().close();
  });

  test("@WF-067 loading skeleton on lists and details, detail error with Try Again, not found, filtered empty", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const t = await trade();
    await staffPage(page, ["operations"]);
    const screens: { path: string; api: RegExp; content: () => ReturnType<Page["getByTestId"]>; detail: boolean }[] = [
      { path: `/admin/inquiries?q=${t.inquiry}`, api: /\/api\/v1\/admin\/inquiries\?/, content: () => shown(page.getByTestId(`inspect-${t.inquiry}`)), detail: false },
      { path: `/admin/rfqs?q=${t.tok}`, api: /\/api\/v1\/admin\/rfqs\?/, content: () => shown(page.getByTestId(`inspect-${t.rfq}`)), detail: false },
      { path: `/admin/quotations?q=${t.tok}`, api: /\/api\/v1\/admin\/quotations\?/, content: () => shown(page.getByTestId(`inspect-${t.quotation}`)), detail: false },
      { path: `/admin/inquiries/${t.inquiry}`, api: new RegExp(`/api/v1/admin/inquiries/${t.inquiry}$`), content: () => page.getByTestId("trade-detail-inquiry"), detail: true },
      { path: `/admin/rfqs/${t.rfq}`, api: new RegExp(`/api/v1/admin/rfqs/${t.rfq}$`), content: () => page.getByTestId("trade-detail-rfq"), detail: true },
      { path: `/admin/quotations/${t.quotation}`, api: new RegExp(`/api/v1/admin/quotations/${t.quotation}$`), content: () => page.getByTestId("trade-detail-quotation"), detail: true },
    ];
    for (const s of screens) {
      // Held, then (details) failed: skeleton → error with the reference → Try Again recovers. Lists: held → content
      // (their error state is covered by the T3-29 spec).
      let fail = s.detail;
      let release: () => void = () => {};
      const held = new Promise<void>((r) => (release = r));
      let first = true;
      await page.route(s.api, async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        if (first) {
          first = false;
          await held;
        }
        if (!fail) return route.fallback();
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_qa33_067" } }),
        });
      });
      await page.goto(s.path);
      await ready(page);
      await expect(page.getByTestId("page-loading").first(), `${s.path} skeleton`).toBeVisible();
      await expect(s.content(), `${s.path} hidden while loading`).toHaveCount(0);
      release();
      if (s.detail) {
        const err = page.getByTestId("load-error");
        await expect(err, s.path).toContainText("We couldn't load this");
        await expect(err).toContainText("req_qa33_067");
        await checkPage(page);
        fail = false;
        await err.getByRole("button", { name: "Try Again" }).click();
      }
      await loaded(page);
      await expect(s.content(), `${s.path} content`).toBeVisible();
      await expect(page.getByTestId("load-error")).toHaveCount(0);
      await page.unrouteAll({ behavior: "wait" });
    }

    // Unknown ids: not found, no detail.
    for (const path of ["/admin/inquiries/INQ-99999999", "/admin/rfqs/RFQ-99999999", "/admin/quotations/QT-99999999"]) {
      await open(page, path);
      await expect(page.getByTestId("not-found"), path).toContainText("We couldn't find this record");
    }
    await checkPage(page);

    // Filtered empty on the RFQ and quotation lists, with Clear Filters back to the list.
    for (const [path, text] of [
      ["/admin/rfqs", "No RFQs match these filters"],
      ["/admin/quotations", "No quotations match these filters"],
    ] as const) {
      await open(page, `${path}?q=${token()}`);
      await expect(shown(page.getByText(text)), path).toBeVisible();
      await checkPage(page);
      await shown(page.getByTestId("clear-filters")).click();
      await loaded(page);
      await expect(page.getByTestId("trade-search"), path).toHaveValue("");
      await expect(page.getByText(text), path).toHaveCount(0);
      // The seed has trade records, so the cleared list shows rows again.
      await expect(page.locator('[data-testid^="inspect-"]:visible').first(), path).toBeVisible();
    }
  });
});
