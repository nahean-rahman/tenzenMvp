// WF-047 quotation composer (`/supplier/quotations/new?rfq=|?inquiry=`, `/supplier/quotations/:id`; spec 05 §9;
// T3-28) and WF-048 quotations list (`/supplier/quotations`, CTO D5 tabs). Covers: compose from an RFQ → autosave on
// blur (SQT-02 then SQT-04, ADR-005 editVersion) → reload keeps the draft → submit (SQT-05) → listed under Submitted;
// compose from an inquiry; revise after the buyer requests a revision (BQT-04 → SQT-07) → Revised listed under
// Submitted with the version diff; withdraw with a required reason (SQT-06); an Unverified supplier sees the server's
// quote-lock reason and cannot submit (BR-VER-13); a stale editVersion (409) offers reload / keep-my-changes;
// permission denied for Logistics and buyer-only users (page and API); the error state with Try Again; axe and no
// horizontal overflow. Every fixture (buyer, supplier, RFQ, inquiry, quotation) is new and fictional (16-letter
// tokens) in the run's throwaway database; seed rows are only read. Reached directly: the M3 switch only
// hides entry points (ADR-007 §8), so no switch is turned on here.
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext, type Page } from "@playwright/test";
import { TEST_PASSWORD, createUser, db, isolateClient } from "../auth/helpers";
import { FLAG_OFF, flagOn } from "../flags";
import { NEEDS_DB, REMOTE, authPost } from "../remote";
import {
  BUYER_OWNER,
  createSupplier,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  originHeader,
  signIn,
  signInFresh,
} from "./helpers";

test.beforeEach(async ({ page }) => {
  test.skip(REMOTE, NEEDS_DB);
  await isolateClient(page);
});

/** 16 random lower-case letters: a word no seed row contains. */
const token = () =>
  Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const ip = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;
const isoDay = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

/** A signed-in API session for a fictional account (own client IP: the auth rate limit is per IP). */
async function apiSession(page: Page, email: string): Promise<APIRequestContext> {
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL,
    extraHTTPHeaders: {
      ...(use.extraHTTPHeaders ?? {}),
      "x-forwarded-for": ip(),
      origin: new URL(use.baseURL ?? "http://localhost:3100").origin,
    },
  });
  const res = await authPost(ctx, "/api/auth/sign-in/email", {
    data: { email, password: TEST_PASSWORD },
  });
  expect(res.status(), `sign-in for ${email}`).toBe(200);
  return ctx;
}

/** A fictional buyer company owner (API session only). */
async function fixtureBuyer(page: Page, tok: string) {
  const u = await createUser({
    tag: `qt-buyer-${tok.slice(0, 6)}`,
    name: "Lena Fischer (fictional)",
    buyerCompany: true,
  });
  return { ...u, api: await apiSession(page, u.email) };
}

/** RFQ-01 + RFQ-03 through the buyer API: a published RFQ open to all verified suppliers. */
async function publishedRfq(buyer: APIRequestContext, tok: string) {
  const cat = await db.category.findFirstOrThrow({
    where: { status: "active", visibility: "public", parentId: null },
    orderBy: { position: "asc" },
  });
  const res = await buyer.post("/api/v1/buyer/rfqs", {
    headers: { "idempotency-key": randomUUID() },
    data: {
      title: `Jute tote bags ${tok} (fictional)`,
      categoryId: cat.id,
      description: "<p>Natural jute tote bags, 40 x 35 cm, two-colour logo print (fictional).</p>",
      quantity: 2000,
      unit: "pcs",
      targetUnitPrice: { amountMinor: 150, currency: "USD" },
      destinationCountry: "DE",
      destinationPort: "Hamburg",
      incoterm: "FOB",
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  const rfq = (await res.json()) as { id: string; title: string };
  const p = await buyer.post(`/api/v1/buyer/rfqs/${rfq.id}/publish`, { data: {} });
  expect(p.status(), await p.text()).toBe(200);
  return rfq;
}

/** A Verified fictional supplier whose owner is signed in on the page (plus an API session). */
async function verifiedSupplier(page: Page, tok: string, members: ("logistics" | "viewer")[] = []) {
  const s = await createSupplier({ tag: `qt-${tok.slice(0, 6)}`, level: "verified", members });
  await signInFresh(page, s.owner.email);
  return { ...s, api: await apiSession(page, s.owner.email) };
}

/** SQT-02 (+ SQT-05) through the supplier API. */
async function apiQuotation(supplier: APIRequestContext, rfqId: string, submit: boolean) {
  const c = await supplier.post("/api/v1/supplier/quotations", {
    headers: { "idempotency-key": randomUUID() },
    data: {
      rfqId,
      unitPrice: { amountMinor: 145, currency: "USD" },
      moq: 500,
      leadTimeDays: 30,
      port: "Chattogram",
      notes: "Natural jute, laminated inside (fictional).",
    },
  });
  expect(c.status(), await c.text()).toBe(201);
  const q = (await c.json()) as { id: string; editVersion: number };
  if (submit) {
    const s = await supplier.post(`/api/v1/supplier/quotations/${q.id}/submit`, { data: {} });
    expect(s.status(), await s.text()).toBe(200);
  }
  return q;
}

const quotationRow = (publicId: string) =>
  db.quotation.findFirstOrThrow({
    where: { publicId, parentQuotationId: null },
    select: {
      status: true,
      version: true,
      editVersion: true,
      unitPriceMinor: true,
      totalMinor: true,
      leadTimeDays: true,
      notes: true,
      validUntil: true,
      withdrawReason: true,
    },
  });

const saveState = (page: Page) => page.getByTestId("quotation-save-state");
const unitPrice = (page: Page) => page.getByRole("textbox", { name: /^Unit price/ });
const leadTime = (page: Page) => page.getByRole("textbox", { name: /^Lead time/ });
const notes = (page: Page) => page.getByRole("textbox", { name: /^Notes to buyer/ });
const quotationIdOf = (page: Page) =>
  /\/supplier\/quotations\/(QT-\d+)$/.exec(new URL(page.url()).pathname)?.[1] ?? null;

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

/** The visible row-actions cell of one quotation (table or card layout). */
const rowActions = (page: Page, id: string) =>
  page.locator(`[data-testid="quotation-actions-${id}"]:visible`);
const rowStatus = (page: Page, id: string) =>
  page
    .locator("tr:visible, li:visible, [role=listitem]:visible")
    .filter({ has: page.locator(`[data-testid="quotation-actions-${id}"]`) })
    .getByTestId("quotation-row-status");

test.describe("@WF-047 @WF-048 supplier quotations (T3-28)", () => {
  test("@WF-047 @WF-048 compose from an RFQ → autosave → reload → submit → listed under Submitted", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const tok = token();
    const buyer = await fixtureBuyer(page, tok);
    const rfq = await publishedRfq(buyer.api, tok);
    await verifiedSupplier(page, tok);

    await page.goto(`/supplier/quotations/new?rfq=${rfq.id}`);
    await expect(page.getByRole("heading", { level: 1, name: "Quotation Composer" })).toBeVisible();
    await expect(page.getByTestId("quotation-source-line")).toContainText(rfq.id);
    await expect(page.getByTestId("quotation-source-line")).toContainText(tok);
    // SQT-02 prefill from the RFQ, shown before the first save.
    await expect(page.getByRole("textbox", { name: /^Quantity/ })).toHaveValue("2,000");
    await expect(page.getByTestId("quotation-unit")).toHaveValue("pcs");
    await expect(saveState(page)).toContainText("Not saved yet");
    await expect(page.getByTestId("quote-lock")).toHaveCount(0);
    await checkPage(page);

    // Blur-first validation: submit with no unit price names the field.
    await page.getByTestId("quotation-submit").click();
    await expect(page.getByTestId("quotation-alert")).toContainText("Unit price");
    await expect(unitPrice(page)).toHaveAttribute("aria-invalid", "true");

    // Autosave on blur creates the draft and moves the URL to it.
    await unitPrice(page).fill("1.45");
    await unitPrice(page).press("Tab");
    await expect.poll(() => quotationIdOf(page), { timeout: 15_000 }).toMatch(/^QT-\d+$/);
    const id = quotationIdOf(page)!;
    await expect(saveState(page)).toContainText(/Saved ·/);
    // A11Y-05: the settled autosave state is a polite status message.
    await expect(saveState(page).getByRole("status")).toHaveText("Draft saved.");
    // Auto total preview: 2,000 × $1.45.
    await expect(page.getByTestId("quotation-total")).toContainText("$2,900.00");
    await leadTime(page).fill("21");
    await leadTime(page).press("Tab");
    const valid = isoDay(20);
    await page.getByTestId("quotation-valid-until").fill(valid);
    // Tab moves between the native date segments, so leave the field explicitly.
    await page.getByTestId("quotation-valid-until").blur();
    await expect(page.getByTestId("quotation-validity-preview")).toContainText("Valid until");
    await expect
      .poll(async () => (await quotationRow(id)).leadTimeDays, { timeout: 15_000 })
      .toBe(21);
    await expect
      .poll(async () => (await quotationRow(id)).validUntil?.toISOString().slice(0, 10))
      .toBe(valid);
    const saved = await quotationRow(id);
    expect(saved.status).toBe("draft");
    expect(saved.unitPriceMinor).toBe(145n);
    expect(saved.totalMinor).toBe(290000n); // the server's total (BR-QT-08)

    // Reload: the draft opens in the composer with the stored values.
    await page.reload();
    await expect(page.getByRole("heading", { level: 1, name: "Quotation Composer" })).toBeVisible();
    await expect(unitPrice(page)).toHaveValue("1.45");
    await expect(leadTime(page)).toHaveValue("21");
    await expect(page.getByTestId("quotation-status")).toContainText("Draft");
    await checkPage(page);

    await page.getByTestId("quotation-submit").click();
    await expect(page.getByTestId("quotation-flash")).toContainText(`${id} was submitted.`);
    await expect(page.getByTestId("quotation-view").getByTestId("quotation-status")).toContainText(
      "Submitted",
    );
    expect((await quotationRow(id)).status).toBe("submitted");
    await checkPage(page);

    await page.goto("/supplier/quotations?tab=submitted");
    await expect(page.getByTestId("quotation-tab-submitted")).toHaveAttribute(
      "aria-current",
      "page",
    );
    await expect(page.getByTestId("quotation-tab-count-submitted")).toContainText("1");
    await expect(rowStatus(page, id)).toContainText("Submitted");
    await checkPage(page);
    await page.getByTestId("quotation-tab-draft").click();
    await expect(page.getByTestId("quotation-empty")).toContainText("No draft quotations");
    await buyer.api.dispose();
  });

  test("@WF-047 compose from an inquiry and submit", async ({ page }) => {
    const tok = token();
    const buyer = await fixtureBuyer(page, tok);
    const supplier = await verifiedSupplier(page, tok);
    const inq = await buyer.api.post("/api/v1/buyer/inquiries", {
      data: {
        supplierId: supplier.publicId,
        quantity: 750,
        unit: "kg",
        message: `Please quote ${tok} jute yarn, 2-ply, natural colour (fictional).`,
      },
    });
    expect(inq.status(), await inq.text()).toBe(201);
    const inquiryId = ((await inq.json()) as { id: string }).id;

    await page.goto(`/supplier/quotations/new?inquiry=${inquiryId}`);
    await expect(page.getByTestId("quotation-source-line")).toContainText(inquiryId);
    await expect(page.getByRole("textbox", { name: /^Quantity/ })).toHaveValue("750");
    await expect(page.getByTestId("quotation-unit")).toHaveValue("kg");
    await checkPage(page);
    await unitPrice(page).fill("3.20");
    await notes(page).fill(`Spun from tossa jute ${tok}.`);
    await page.getByTestId("quotation-submit").click();
    await expect(page.getByTestId("quotation-flash")).toContainText("was submitted.");
    const id = quotationIdOf(page)!;
    expect(id).toMatch(/^QT-\d+$/);
    const row = await quotationRow(id);
    expect(row.status).toBe("submitted");
    expect(row.totalMinor).toBe(240000n);
    // BR-QT-02: an empty validity becomes submission + 14 days.
    expect(row.validUntil?.toISOString().slice(0, 10)).toBe(isoDay(14));
    const inquiry = await db.inquiry.findFirstOrThrow({
      where: { publicId: inquiryId },
      select: { status: true },
    });
    expect(inquiry.status).toBe("quoted");
    await buyer.api.dispose();
    await supplier.api.dispose();
  });

  test("@WF-047 @WF-048 revise after the buyer requests a revision → Revised under Submitted with the diff", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const tok = token();
    const buyer = await fixtureBuyer(page, tok);
    const rfq = await publishedRfq(buyer.api, tok);
    const supplier = await verifiedSupplier(page, tok);
    const q = await apiQuotation(supplier.api, rfq.id, true);
    const rr = await buyer.api.post(`/api/v1/buyer/quotations/${q.id}/request-revision`, {
      data: { note: "Please quote a 20-day lead time." },
    });
    expect(rr.status(), await rr.text()).toBe(200);

    await page.goto("/supplier/quotations?tab=revision_requested");
    await expect(rowStatus(page, q.id)).toContainText("Revision Requested");
    await rowActions(page, q.id).getByRole("link", { name: "Revise" }).click();
    await expect(page.getByTestId("quotation-revision-request")).toContainText("20-day lead time");
    await checkPage(page);
    await page.getByTestId("quotation-revise").click();
    await expect(page.getByRole("heading", { level: 1, name: "Revise Quotation" })).toBeVisible();
    await expect(leadTime(page)).toHaveValue("30");
    await leadTime(page).fill("20");
    await checkPage(page);
    await page.getByRole("button", { name: "Submit Revision" }).click();
    await expect(page.getByTestId("quotation-flash")).toContainText(
      `Version 2 of ${q.id} was sent.`,
    );
    const view = page.getByTestId("quotation-view");
    await expect(view.getByTestId("quotation-status")).toContainText("Revised");
    await expect(view.getByTestId("quotation-version")).toContainText("Version 2");
    const diff = page.getByTestId("quotation-version-diff");
    await expect(diff).toContainText("Changes from version 1 to version 2");
    await expect(diff).toContainText("30 days");
    await expect(diff).toContainText("20 days");
    await checkPage(page);
    const row = await quotationRow(q.id);
    expect(row).toMatchObject({ status: "revised", version: 2, leadTimeDays: 20 });

    // CTO D5: Revised is listed under Submitted with its exact badge.
    await page.goto("/supplier/quotations?tab=submitted");
    await expect(rowStatus(page, q.id)).toContainText("Revised");
    await expect(page.getByTestId("quotation-tab-count-revision_requested")).toContainText("0");
    await buyer.api.dispose();
    await supplier.api.dispose();
  });

  test("@WF-048 withdraw with a required reason", async ({ page }) => {
    const tok = token();
    const buyer = await fixtureBuyer(page, tok);
    const rfq = await publishedRfq(buyer.api, tok);
    const supplier = await verifiedSupplier(page, tok);
    const q = await apiQuotation(supplier.api, rfq.id, true);

    await page.goto("/supplier/quotations");
    await expect(page.getByTestId("quotation-tab-count-all")).toContainText("1");
    await rowActions(page, q.id).getByTestId("quotation-withdraw").click();
    const dialog = page.getByRole("alertdialog", {
      name: new RegExp(`Withdraw quotation ${q.id}`),
    });
    await expect(dialog).toBeVisible();
    await dialog.getByTestId("reason-dialog-confirm").click();
    await expect(dialog.getByRole("textbox", { name: /Reason/ })).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await expectNoAxeViolations(page);
    await dialog.getByRole("textbox", { name: /Reason/ }).fill("Raw jute prices rose this week.");
    await dialog.getByTestId("reason-dialog-confirm").click();
    await expect(dialog).toBeHidden();
    await expect(page.getByTestId("quotation-list-flash")).toContainText(`${q.id} was withdrawn.`);
    await expect(page.getByTestId("quotation-tab-count-withdrawn")).toContainText("1");
    await expect(rowStatus(page, q.id)).toContainText("Withdrawn");
    expect(await quotationRow(q.id)).toMatchObject({
      status: "withdrawn",
      withdrawReason: "Raw jute prices rose this week.",
    });
    await page.goto(`/supplier/quotations/${q.id}`);
    // A11Y-10: the tab title names the record.
    await expect(page).toHaveTitle(`${q.id} · Quotation | Tenzen.shop`);
    await expect(page.getByTestId("quotation-view")).toContainText(
      "Raw jute prices rose this week.",
    );
    await expect(page.getByTestId("quotation-withdraw")).toHaveCount(0);
    await checkPage(page);
    await buyer.api.dispose();
    await supplier.api.dispose();
  });

  test("@WF-047 an Unverified supplier sees the quote-lock reason and cannot submit", async ({
    page,
  }) => {
    const tok = token();
    const buyer = await fixtureBuyer(page, tok);
    const rfq = await publishedRfq(buyer.api, tok);
    const s = await createSupplier({ tag: `qt-unv-${tok.slice(0, 6)}`, level: "unverified" });
    // Active but Unverified: the RFQ is visible (all_verified needs an active company) but not quotable (BR-VER-13).
    await db.supplierCompany.update({ where: { id: s.companyId }, data: { status: "active" } });
    await signInFresh(page, s.owner.email);

    await page.goto(`/supplier/quotations/new?rfq=${rfq.id}`);
    const lock = page.getByTestId("quote-lock");
    await expect(lock).toContainText("Get verified to send quotations on RFQs.");
    await expect(lock.getByRole("link", { name: "Go to Verification" })).toHaveAttribute(
      "href",
      "/supplier/verification",
    );
    await expect(page.getByTestId("quotation-submit")).toBeDisabled();
    await expect(page.getByTestId("quotation-save-draft")).toBeDisabled();
    await checkPage(page);
    const res = await page.request.post("/api/v1/supplier/quotations", {
      headers: { ...originHeader(page), "idempotency-key": randomUUID() },
      data: { rfqId: rfq.id },
    });
    expect(res.status()).toBe(403);
    expect(
      ((await res.json()) as { error: { details: { reason: string } } }).error.details.reason,
    ).toBe("supplier_not_verified");
    expect(await db.quotation.count({ where: { supplierId: s.companyId } })).toBe(0);
    await buyer.api.dispose();
  });

  test("@WF-047 a stale editVersion (409) offers reload or keep-my-changes", async ({ page }) => {
    test.setTimeout(90_000);
    const tok = token();
    const buyer = await fixtureBuyer(page, tok);
    const rfq = await publishedRfq(buyer.api, tok);
    const supplier = await verifiedSupplier(page, tok);
    const q = await apiQuotation(supplier.api, rfq.id, false);

    await page.goto(`/supplier/quotations/${q.id}`);
    await expect(page.getByRole("heading", { level: 1, name: "Quotation Composer" })).toBeVisible();
    await expect(notes(page)).toHaveValue("Natural jute, laminated inside (fictional).");

    /** Another tab (same company) saves first. */
    const otherTabSaves = async (text: string) => {
      const cur = await supplier.api.get(`/api/v1/supplier/quotations/${q.id}`);
      const { editVersion } = (await cur.json()) as { editVersion: number };
      const res = await supplier.api.patch(`/api/v1/supplier/quotations/${q.id}`, {
        data: { notes: text, editVersion },
      });
      expect(res.status(), await res.text()).toBe(200);
    };

    // 1) Keep my changes: the latest version plus this page's edit.
    await otherTabSaves("Changed in another tab");
    await leadTime(page).fill("18");
    await leadTime(page).press("Tab");
    const banner = page.getByRole("region", { name: "Someone else changed this quotation draft" });
    await expect(banner).toBeVisible({ timeout: 15_000 });
    await expect(banner).toBeFocused();
    await expect(saveState(page)).toContainText("Not saved: changed elsewhere");
    await expect(page.getByTestId("quotation-submit")).toBeDisabled();
    await expectNoAxeViolations(page);
    await banner.getByRole("button", { name: "View Changes" }).click();
    const dialog = page.getByRole("dialog", { name: "Compare your changes" });
    await expect(dialog).toContainText("18");
    await dialog.getByRole("button", { name: "Keep My Changes" }).click();
    await expect(banner).toHaveCount(0);
    await expect.poll(async () => (await quotationRow(q.id)).leadTimeDays).toBe(18);
    expect((await quotationRow(q.id)).notes).toBe("Changed in another tab");
    await expect(notes(page)).toHaveValue("Changed in another tab");

    // 2) Reload: this page's unsaved edit is dropped for the latest version.
    await otherTabSaves("Second edit elsewhere");
    await notes(page).fill("My edit that loses");
    await notes(page).press("Tab");
    await expect(banner).toBeVisible({ timeout: 15_000 });
    await banner.getByRole("button", { name: "Reload Latest Version" }).click();
    await expect(banner).toHaveCount(0);
    await expect(notes(page)).toHaveValue("Second edit elsewhere");
    expect((await quotationRow(q.id)).notes).toBe("Second edit elsewhere");
    await buyer.api.dispose();
    await supplier.api.dispose();
  });

  test("@WF-047 @WF-048 permission denied: Logistics member and buyer-only user (pages and API)", async ({
    page,
  }) => {
    const tok = token();
    const s = await createSupplier({
      tag: `qt-perm-${tok.slice(0, 6)}`,
      level: "verified",
      members: ["logistics"],
    });
    await signInFresh(page, s.members.logistics!.email);
    for (const path of [
      "/supplier/quotations",
      "/supplier/quotations/new?rfq=RFQ-1001",
      "/supplier/quotations/QT-1001",
    ]) {
      await page.goto(path);
      await expect(page.getByTestId("permission-denied")).toBeVisible();
      await expect(page.getByTestId("quotation-list")).toHaveCount(0);
      await expect(page.getByTestId("quotation-form")).toHaveCount(0);
    }
    await checkPage(page);
    const api = await page.request.get("/api/v1/supplier/quotations");
    expect(api.status()).toBe(403);
    const create = await page.request.post("/api/v1/supplier/quotations", {
      headers: { ...originHeader(page), "idempotency-key": randomUUID() },
      data: { rfqId: "RFQ-1001" },
    });
    expect(create.status()).toBe(403);

    await signIn(page, BUYER_OWNER);
    await page.goto("/supplier/quotations");
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(page.getByTestId("quotation-list")).toHaveCount(0);
    expect((await page.request.get("/api/v1/supplier/quotations")).status()).toBe(403);
  });

  test("@WF-048 @WF-047 load failure shows the error state with Try Again", async ({ page }) => {
    const tok = token();
    const s = await createSupplier({ tag: `qt-err-${tok.slice(0, 6)}`, level: "verified" });
    await signInFresh(page, s.owner.email);
    let fail = true;
    const body = JSON.stringify({
      error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_wf048" },
    });
    await page.route("**/api/v1/supplier/quotations?*", (route) =>
      fail
        ? route.fulfill({ status: 500, contentType: "application/json", body })
        : route.continue(),
    );
    await page.goto("/supplier/quotations");
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load your quotations");
    await expect(err).toContainText("req_wf048");
    await checkPage(page);
    fail = false;
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByTestId("quotation-empty")).toContainText("No quotations yet");
    await checkPage(page);

    await page.route("**/api/v1/supplier/quotations/QT-*", (route) =>
      route.fulfill({ status: 500, contentType: "application/json", body }),
    );
    await page.goto("/supplier/quotations/QT-1001");
    await expect(page.getByTestId("load-error")).toContainText("We couldn't load this quotation");
    await page.unroute("**/api/v1/supplier/quotations/QT-*");
    await page.goto("/supplier/quotations/QT-99999999");
    await expect(page.getByTestId("quotation-not-found")).toContainText(
      "We couldn't find that quotation",
    );
    await page.goto("/supplier/quotations/new");
    await expect(page.getByTestId("quotation-no-source")).toContainText("Choose what to quote");
    await checkPage(page);
  });
});

// ---- D-31 approved extras (flag-gated; each test runs on the side of its flag the environment runs) ----------------

test.describe("@WF-047 approved quotation extras (D-31)", () => {
  test("@WF-047 Templates (B-08, FF_QUOTATION_TEMPLATES): save the current terms, Use prefills another quotation, rename and delete", async ({
    page,
  }) => {
    test.skip(!(await flagOn("FF_QUOTATION_TEMPLATES")), FLAG_OFF("FF_QUOTATION_TEMPLATES"));
    test.setTimeout(150_000);
    const tok = token();
    const buyer = await fixtureBuyer(page, tok);
    const first = await publishedRfq(buyer.api, tok);
    const second = await publishedRfq(buyer.api, `${tok}b`);
    await verifiedSupplier(page, tok);

    await page.goto(`/supplier/quotations/new?rfq=${first.id}`);
    const panel = page.getByTestId("quotation-templates");
    await expect(panel.getByRole("heading", { name: "Templates" })).toBeVisible();
    await expect(panel.getByTestId("templates-empty")).toBeVisible();
    await unitPrice(page).fill("1.45");
    await unitPrice(page).press("Tab");
    await expect.poll(() => quotationIdOf(page), { timeout: 15_000 }).toMatch(/^QT-\d+$/);
    await leadTime(page).fill("21");
    await leadTime(page).press("Tab");
    await notes(page).fill(`GOTS cotton lining, sample in 7 days ${tok}`);
    await notes(page).press("Tab");
    await checkPage(page);

    // Save Current as Template (SQT-10): name required, the terms only.
    const name = `Standard FOB ${tok}`;
    await panel.getByTestId("templates-save-current").click();
    const dlg = page.getByRole("dialog", { name: "Save these terms as a template" });
    await dlg.getByTestId("template-name-confirm").click();
    await expect(dlg).toContainText("Give the template a name.");
    await dlg.getByTestId("template-name").fill(name);
    await dlg.getByTestId("template-name-confirm").click();
    await expect(dlg).toBeHidden();
    await expect(panel.getByTestId("quotation-template")).toContainText(name);
    const stored = await db.quotationTemplate.findFirstOrThrow({ where: { name }, select: { terms: true } });
    expect(stored.terms).toMatchObject({ leadTimeDays: 21, notes: `GOTS cotton lining, sample in 7 days ${tok}`, unit: "pcs" });
    expect(stored.terms).not.toHaveProperty("unitPrice");

    // Use on another RFQ: terms prefilled, quantity and price untouched (B-08), and the draft autosaves.
    await page.goto(`/supplier/quotations/new?rfq=${second.id}`);
    await expect(leadTime(page)).toHaveValue("");
    await page.getByTestId("quotation-templates").getByRole("button", { name: `Use template ${name}` }).click();
    await expect(page.getByTestId("template-applied")).toContainText(`Terms from “${name}” filled in.`);
    await expect(leadTime(page)).toHaveValue("21");
    await expect(notes(page)).toHaveValue(`GOTS cotton lining, sample in 7 days ${tok}`);
    await expect(unitPrice(page)).toHaveValue("");
    await expect(page.getByRole("textbox", { name: /^Quantity/ })).toHaveValue("2,000");
    await checkPage(page);

    // Manage: rename (SQT-11) and delete (SQT-12).
    await page.getByTestId("templates-manage").click();
    const manage = page.getByRole("dialog", { name: "Quotation templates" });
    await manage.getByRole("button", { name: `Rename template ${name}` }).click();
    const rename = page.getByRole("dialog", { name: new RegExp(`Rename template`) });
    await rename.getByTestId("template-name").fill(`${name} v2`);
    await rename.getByTestId("template-name-confirm").click();
    await expect(rename).toBeHidden();
    await expect(manage).toContainText(`${name} v2`);
    await manage.getByRole("button", { name: `Delete template ${name} v2` }).click();
    const del = page.getByRole("alertdialog", { name: new RegExp(`Delete template ${name} v2`) });
    await del.getByRole("button", { name: "Delete Template" }).click();
    await expect(del).toBeHidden();
    await manage.getByRole("button", { name: "Done" }).first().click();
    await expect(page.getByTestId("quotation-templates").getByTestId("templates-empty")).toBeVisible();
    expect(await db.quotationTemplate.count({ where: { name: { startsWith: name } } })).toBe(0);
  });

  test("@WF-047 @WF-048 Messages on a submitted RFQ quotation (B-71, FF_RFQ_MESSAGES): the buyer shows as Buyer; the supplier replies", async ({
    page,
  }) => {
    test.skip(!(await flagOn("FF_RFQ_MESSAGES")), FLAG_OFF("FF_RFQ_MESSAGES"));
    test.setTimeout(120_000);
    const tok = token();
    const buyer = await fixtureBuyer(page, tok);
    const rfq = await publishedRfq(buyer.api, tok);
    const sup = await verifiedSupplier(page, tok);
    const q = await apiQuotation(sup.api, rfq.id, true);
    const question = `Can you do 1,500 pcs? ${tok}`;
    const b = await buyer.api.post(`/api/v1/buyer/quotations/${q.id}/messages`, {
      headers: { "idempotency-key": randomUUID() },
      data: { body: question },
    });
    expect(b.status(), await b.text()).toBe(201);

    await page.goto(`/supplier/quotations/${q.id}`);
    const panel = page.getByTestId("quotation-messages");
    await expect(panel.getByRole("heading", { name: "Messages", exact: true })).toBeVisible();
    await expect(panel.getByText(question)).toBeVisible();
    // BR-RFQ-13: the buyer person is never named to the supplier.
    await expect(panel).toContainText("Buyer");
    await expect(panel).not.toContainText("Lena Fischer");
    await checkPage(page);

    const reply = `Yes, same price per piece. ${tok}`;
    await panel.getByRole("textbox", { name: /Reply to Buyer/ }).fill(reply);
    await panel.getByRole("button", { name: /Send/ }).click();
    await expect(panel.getByText(reply)).toBeVisible();
    // The buyer's side of the same thread (BQT-08) has both messages.
    await expect
      .poll(async () => {
        const seen = (await (await buyer.api.get(`/api/v1/buyer/quotations/${q.id}/messages`)).json()) as {
          items: { body: string }[];
        };
        return seen.items.map((m) => m.body);
      }, { timeout: 15_000 })
      .toEqual(expect.arrayContaining([question, reply]));
    await sup.api.dispose();
    await buyer.api.dispose();
  });
});
