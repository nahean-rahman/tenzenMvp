// WF-067 admin trade monitoring (`/admin/inquiries`, `/admin/rfqs`, `/admin/quotations` + detail pages; spec 06 §8;
// T3-29; ATRD-01..12). Covers: the three lists with filters (status, signal, flagged, assignee, search) and the
// monitoring signals — the seeded INQ-3310 (unanswered > 48h, flagged, assigned, staff note) and RFQ-8828 (0 quotes
// after 72h) are only read; the inquiry thread is read-only and never shows the supplier team's internal notes
// (BR-INQ-09); flag → clear flag, assign / unassign, add a staff note; remove an RFQ with a required reason →
// Removed; quotation list and detail; the role matrix (Super Admin / Operations: everything; Moderator: flag and clear
// only; Verification / Disputes / Support: read only; Finance: denied on pages and API) with the buttons a role can't
// use absent; Escalate and Release / Close held absent while FF_TRADE_ESCALATION / FF_TRADE_HOLD are off; the error
// state with Try Again; axe and no horizontal overflow. Every other fixture (buyer, supplier, RFQ, inquiry, quotation,
// staff) is new and fictional (16-letter tokens) in the run's throwaway database. Reached directly: the M3 switch
// only hides entry points (ADR-007 §8), so no switch is turned on here.
import { randomInt, randomUUID } from "node:crypto";
import { expect, request, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { TEST_PASSWORD, createUser } from "../auth/helpers";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { FLAG_OFF, flagOn } from "../flags";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE, authPost } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import { createSupplier } from "../supplier/helpers";
import { auditRows, db, expectSupportConsoleOnly, loaded, ready, shown, staffPage } from "./fixtures";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

test.beforeEach(() => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
});

/** 16 random lower-case letters: a word no seed row contains. */
const token = () => Array.from({ length: 16 }, () => String.fromCharCode(97 + randomInt(26))).join("");
const ip = () => `10.${randomInt(1, 255)}.${randomInt(0, 256)}.${randomInt(1, 255)}`;

/** A signed-in API session for a fictional account (own client IP: the auth rate limit is per IP). */
async function apiSession(email: string): Promise<APIRequestContext> {
  const use = test.info().project.use;
  const ctx = await request.newContext({
    baseURL: use.baseURL,
    extraHTTPHeaders: {
      ...(use.extraHTTPHeaders ?? {}),
      "x-forwarded-for": ip(),
      origin: new URL(use.baseURL ?? "http://localhost:3100").origin,
    },
  });
  const res = await authPost(ctx, "/api/auth/sign-in/email", { data: { email, password: TEST_PASSWORD } });
  expect(res.status(), `sign-in for ${email}`).toBe(200);
  return ctx;
}

interface Trade {
  tok: string;
  buyerUserId: string;
  buyerCompany: string;
  rfq: string;
  inquiry?: string;
  quotation?: string;
  internalNote?: string;
  reply?: string;
}

/**
 * A fictional buyer (BUY-), a Verified supplier, a published RFQ (RFQ-01 + RFQ-03) and optionally an inquiry with a
 * supplier reply and an internal note (INQ-01, SINQ-04) and a submitted quotation on the RFQ (SQT-02 + SQT-05).
 */
async function trade(opts: { inquiry?: boolean; quotation?: boolean } = {}): Promise<Trade> {
  const tok = token();
  const tag = `trd-${tok.slice(0, 6)}`;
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
      description: "<p>Natural jute tote bags, 40 x 35 cm, two-colour logo print (fictional).</p>",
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
  const out: Trade = { tok, buyerUserId: buyerUser.id, buyerCompany: `${tag} GmbH (fictional)`, rfq };

  if (opts.inquiry || opts.quotation) {
    const s = await createSupplier({ tag, level: "verified" });
    const supplier = await apiSession(s.owner.email);
    if (opts.inquiry) {
      const inq = await buyer.post("/api/v1/buyer/inquiries", {
        data: { supplierId: s.publicId, message: `Please quote ${tok} jute shopping bags (fictional).` },
      });
      expect(inq.status(), await inq.text()).toBe(201);
      out.inquiry = ((await inq.json()) as { id: string }).id;
      out.reply = `Thanks, we can make ${tok} bags in 30 days (fictional).`;
      out.internalNote = `Internal ${tok}: check the print team's capacity first.`;
      for (const [body, internal] of [
        [out.internalNote, true],
        [out.reply, false],
      ] as const) {
        const m = await supplier.post(`/api/v1/supplier/inquiries/${out.inquiry}/messages`, {
          headers: { "idempotency-key": randomUUID() },
          data: { body, attachmentUploadIds: [], internal },
        });
        expect(m.status(), await m.text()).toBe(201);
      }
    }
    if (opts.quotation) {
      const c = await supplier.post("/api/v1/supplier/quotations", {
        headers: { "idempotency-key": randomUUID() },
        data: {
          rfqId: rfq,
          unitPrice: { amountMinor: 145, currency: "USD" },
          moq: 500,
          leadTimeDays: 30,
          port: "Chattogram",
          notes: `Natural jute ${tok}, laminated inside (fictional).`,
        },
      });
      expect(c.status(), await c.text()).toBe(201);
      out.quotation = ((await c.json()) as { id: string }).id;
      const sub = await supplier.post(`/api/v1/supplier/quotations/${out.quotation}/submit`, { data: {} });
      expect(sub.status(), await sub.text()).toBe(200);
    }
    await supplier.dispose();
  }
  await buyer.dispose();
  return out;
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await ready(page);
  await loaded(page);
}

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

/** Picks an option of a labelled DS Select (Radix). */
async function pick(page: Page, label: string, option: string, scope = page.getByTestId("trade-filters")) {
  await scope.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

/** The visible row / card of one record in a list (table or card layout). */
const rowOf = (page: Page, id: string) =>
  page
    .locator("tr:visible, li:visible, [role=listitem]:visible")
    .filter({ has: page.locator(`[data-testid="inspect-${id}"]`) });

test.describe("@WF-067 admin trade monitoring (T3-29)", () => {
  test("@WF-067 inquiries: seeded signals, filters, read-only thread without internal notes", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(150_000);
    const t = await trade({ inquiry: true });
    // B-46 (approved D-31): a support-only user holds no Admin console; Disputes reads trade records only.
    await staffPage(page, ["disputes"], "inq-read");

    // Seeded INQ-3310: unanswered > 48h, flagged (off-platform payment), assigned to Rafiq, one staff note.
    await open(page, "/admin/inquiries?signal=unanswered_48h&q=INQ-3310");
    await expect(page.getByRole("heading", { level: 1, name: "Inquiry, RFQ & Quotation Monitoring" })).toBeVisible();
    await expect(page.getByTestId("trade-tabs").getByRole("link", { name: "Inquiries" })).toHaveAttribute("aria-current", "page");
    const seeded = rowOf(page, "INQ-3310");
    await expect(seeded).toHaveCount(1);
    await expect(seeded.locator('[data-signal="unanswered_48h"]')).toBeVisible();
    await expect(seeded.locator('[data-signal="flagged"]')).toBeVisible();
<<<<<<< HEAD
    // The held filter and the held / escalated signals follow FF_TRADE_HOLD / FF_TRADE_ESCALATION (D-31 approved
    // both; each is offered only while its flag is on). Remote runs cannot read the flags, so they skip this part.
    const holdOn = REMOTE ? null : await flagOn("FF_TRADE_HOLD");
    const escalationOn = REMOTE ? null : await flagOn("FF_TRADE_ESCALATION");
    if (holdOn !== null) await expect(page.getByTestId("trade-filters").getByText("Held only")).toHaveCount(holdOn ? 1 : 0);
    await page.getByTestId("trade-filters").getByRole("combobox", { name: "Signal" }).click();
    await expect(page.getByRole("option", { name: "Unanswered > 48h" })).toBeVisible();
    if (holdOn !== null) await expect(page.getByRole("option", { name: "Held" })).toHaveCount(holdOn ? 1 : 0);
    if (escalationOn !== null) await expect(page.getByRole("option", { name: "Escalated" })).toHaveCount(escalationOn ? 1 : 0);
=======
    // FF_TRADE_HOLD off: no held filter or signal. FF_TRADE_ESCALATION on (B-75 approved D-31): the Escalated signal.
    await expect(page.getByTestId("trade-filters").getByText("Held only")).toHaveCount(0);
    await page.getByTestId("trade-filters").getByRole("combobox", { name: "Signal" }).click();
    await expect(page.getByRole("option", { name: "Unanswered > 48h" })).toBeVisible();
    await expect(page.getByRole("option", { name: "Held" })).toHaveCount(0);
    await expect(page.getByRole("option", { name: "Escalated" })).toHaveCount(1);
>>>>>>> 7c081ac (test(d31): admin e2e follows approved rules)
    await page.keyboard.press("Escape");
    await checkPage(page);

    await shown(page.getByTestId("inspect-INQ-3310")).click();
    await expect(page).toHaveURL(/\/admin\/inquiries\/INQ-3310$/);
    await loaded(page);
    await expect(page.getByTestId("trade-status")).toContainText("Sent");
    await expect(page.getByTestId("case-assignee")).toContainText("Rafiq");
    await expect(page.getByTestId("trade-flag-item").filter({ hasText: "Off-platform payment attempt" })).toHaveAttribute(
      "data-flag-status",
      "open",
    );
    await expect(page.getByTestId("trade-note")).toContainText("Off-platform payment offer in the first message.");
    await expect(page.getByTestId("trade-thread")).toContainText("personal account outside the platform");
    // Disputes reads only: no flag, clear, assign, note, suspend or escalate controls.
    for (const id of ["trade-flag", "trade-clear-flag", "assign-panel", "note-add", "suspend-buyer", "escalate", "release-held"]) {
      await expect(page.getByTestId(id)).toHaveCount(0);
    }
    await checkPage(page);

    // A fresh inquiry: filters by status + search; the thread shows the reply and never the internal note.
    await open(page, "/admin/inquiries");
    await pick(page, "Status", "Replied");
    await page.getByTestId("apply-filters").click();
    // `q` matches the inquiry id, product, buyer company and supplier names (ATRD-01), not message text.
    await page.getByTestId("trade-search").fill(t.inquiry!);
    await page.getByTestId("trade-search-submit").click();
    await loaded(page);
    await expect(rowOf(page, t.inquiry!)).toHaveCount(1);
    await expect(rowOf(page, t.inquiry!)).toContainText("Replied");
    await expect(rowOf(page, t.inquiry!).locator("[data-signal]")).toHaveCount(0);
    // Flagged only → the fresh (unflagged) inquiry drops out: the filtered-empty state.
    await page.getByTestId("trade-filters").getByText("Flagged only").click();
    await page.getByTestId("apply-filters").click();
    await loaded(page);
    await expect(shown(page.getByText("No inquiries match these filters"))).toBeVisible();
    await shown(page.getByTestId("clear-filters")).click();
    await loaded(page);

    await open(page, `/admin/inquiries/${t.inquiry}`);
    const thread = page.getByTestId("trade-thread");
    await expect(thread).toContainText(t.reply!);
    await expect(thread).toContainText(`Please quote ${t.tok}`);
    await expect(thread).not.toContainText(t.internalNote!);
    await expect(thread.locator('li[data-kind="note"]')).toHaveCount(0);
    await expect(page.getByTestId("trade-buyer")).toContainText(t.buyerCompany);
    await checkPage(page);
  });

  test("@WF-067 operations: flag → clear flag, assign / unassign and add a staff note on an inquiry", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(150_000);
    const t = await trade({ inquiry: true });
    const ops = await staffPage(page, ["operations"]);
    await open(page, `/admin/inquiries/${t.inquiry}`);
    await expect(page.getByTestId("flags-empty")).toBeVisible();

    // Flag (ATRD-07): a reason is required.
    await page.getByTestId("trade-flag").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByTestId("flag-dialog-confirm").click();
    await expect(dialog.getByText("Choose a reason.")).toBeVisible();
    await pick(page, "Reason", "Spam", dialog);
    await dialog.getByRole("textbox", { name: /Note/ }).fill(`Bulk copy-paste ${t.tok}`);
    await checkPage(page);
    await dialog.getByTestId("flag-dialog-confirm").click();
    await expect(page.getByText(`${t.inquiry} flagged`)).toBeVisible();
    const item = page.getByTestId("trade-flag-item").first();
    await expect(item).toHaveAttribute("data-flag-status", "open");
    await expect(item).toContainText("Spam");
    await expect(item).toContainText(`Bulk copy-paste ${t.tok}`);
    const inquiryRow = await db.inquiry.findFirstOrThrow({ where: { publicId: t.inquiry! }, select: { id: true, status: true } });
    const hit = await db.flagHit.findFirstOrThrow({ where: { targetType: "inquiry", targetId: inquiryRow.id } });
    expect(hit.reasonCode).toBe("spam");
    expect(hit.status).toBe("open");
    expect(inquiryRow.status).toBe("replied");
    expect(await auditRows("inquiry.flagged", { entityPublicId: t.inquiry! })).toHaveLength(1);

    // The list shows the Flagged signal and the flagged filter finds it.
    await open(page, `/admin/inquiries?signal=flagged&q=${t.inquiry}`);
    await expect(rowOf(page, t.inquiry!).locator('[data-signal="flagged"]')).toBeVisible();
    await shown(page.getByTestId(`inspect-${t.inquiry}`)).click();
    await loaded(page);

    // Clear flag (ATRD-12) with an optional note.
    await page.getByTestId("trade-clear-flag").click();
    await page.getByRole("dialog").getByRole("textbox", { name: /Note/ }).fill("Genuine buyer, checked.");
    await page.getByTestId("clear-dialog-confirm").click();
    await expect(page.getByText("Flag cleared")).toBeVisible();
    await expect(page.getByTestId("trade-flag-item").first()).toHaveAttribute("data-flag-status", "dismissed");
    await expect(page.getByTestId("trade-clear-flag")).toHaveCount(0);
    expect((await db.flagHit.findUniqueOrThrow({ where: { id: hit.id } })).status).toBe("dismissed");

    // Assign to me (ATRD-09), then the list's "Assigned to me" filter finds it; unassign.
    await page.getByTestId("assign-me").click();
    await expect(page.getByTestId("case-assignee")).toContainText("(you)");
    const tc = await db.tradeCase.findFirstOrThrow({ where: { inquiryId: inquiryRow.id } });
    expect(tc.assignedToId).toBe(ops.id);
    await open(page, "/admin/inquiries");
    await pick(page, "Assignee", "Assigned to me");
    await page.getByTestId("apply-filters").click();
    await page.getByTestId("trade-search").fill(t.inquiry!);
    await page.getByTestId("trade-search-submit").click();
    await loaded(page);
    await expect(rowOf(page, t.inquiry!)).toHaveCount(1);
    await open(page, `/admin/inquiries/${t.inquiry}`);
    await page.getByTestId("unassign").click();
    await expect(page.getByTestId("case-assignee")).toHaveText("Unassigned");
    expect((await db.tradeCase.findUniqueOrThrow({ where: { id: tc.id } })).assignedToId).toBeNull();

    // Staff note (ATRD-10): empty is refused in the form, then added.
    await page.getByTestId("note-add").click();
    await expect(page.getByText("Write a note first.")).toBeVisible();
    const note = `Watching ${t.tok} for repeat spam.`;
    await page.getByTestId("note-body").fill(note);
    await page.getByTestId("note-add").click();
    await expect(page.getByTestId("trade-note").filter({ hasText: note })).toContainText("Operations");
    expect(await db.tradeNote.count({ where: { inquiryId: inquiryRow.id, body: note } })).toBe(1);
    await checkPage(page);
  });

  test("@WF-067 RFQs: seeded 0 quotes after 72h, remove an RFQ with a required reason → Removed", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(150_000);
    const t = await trade();
    await staffPage(page, ["super_admin"]);

    await open(page, "/admin/rfqs?signal=zero_quotes_72h&q=RFQ-8828");
    await expect(page.getByTestId("trade-tabs").getByRole("link", { name: "RFQs" })).toHaveAttribute("aria-current", "page");
    const seeded = rowOf(page, "RFQ-8828");
    await expect(seeded).toHaveCount(1);
    await expect(seeded.locator('[data-signal="zero_quotes_72h"]')).toBeVisible();
    await checkPage(page);
    await shown(page.getByTestId("inspect-RFQ-8828")).click();
    await loaded(page);
    await expect(page.getByTestId("rfq-quote-count")).toHaveText("0");
    await expect(page.getByTestId("rfq-no-quotations")).toContainText("No quotations yet");
    // Read only for the seed: the remove button exists, but it is never pressed here.
    await expect(page.getByTestId("remove-rfq")).toBeVisible();
    await checkPage(page);

    // The fresh RFQ: search, inspect, Suspend Buyer links to the posting user (WF-060).
    await open(page, `/admin/rfqs?q=${t.tok}`);
    await expect(rowOf(page, t.rfq)).toContainText("Published");
    await shown(page.getByTestId(`inspect-${t.rfq}`)).click();
    await loaded(page);
    await expect(page.getByTestId("suspend-buyer")).toHaveAttribute("href", `/admin/users/${t.buyerUserId}`);
    // FF_TRADE_ESCALATION on (B-75 approved D-31): Escalate (reason) marks the case escalated with actor and time
    // and alerts every Super Admin (ATRD-08); the record keeps its status and the button goes away.
    await page.getByTestId("escalate").click();
    const esc = page.getByRole("alertdialog");
    await expect(esc).toContainText(`Escalate RFQ ${t.rfq}?`);
    await esc.getByRole("textbox", { name: /Reason/ }).fill(`Possible fraud pattern on ${t.tok} (fictional).`);
    await esc.getByTestId("escalate-dialog-confirm").click();
    await expect(page.getByText(`${t.rfq} escalated`)).toBeVisible();
    await expect(page.getByTestId("escalate")).toHaveCount(0);
    await expect(page.getByTestId("trade-status")).toContainText("Published");
    expect(await auditRows("trade_case.escalated", { entityPublicId: t.rfq })).toHaveLength(1);
    const escalatedCase = await db.tradeCase.findFirstOrThrow({ where: { escalatedAt: { not: null }, escalationReason: { contains: t.tok } } });
    expect(escalatedCase.escalatedById).not.toBeNull();

    // Remove (ATRD-11): DS ReasonDialog names the RFQ; the reason is required.
    await page.getByTestId("remove-rfq").click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText(`Remove RFQ ${t.rfq}`);
    await dialog.getByTestId("reason-dialog-confirm").click();
    await expect(dialog.getByRole("textbox", { name: /Reason/ })).toHaveAttribute("aria-invalid", "true");
    await checkPage(page);
    const reason = `Duplicate listing ${t.tok} posted three times.`;
    await dialog.getByRole("textbox", { name: /Reason/ }).fill(reason);
    await dialog.getByTestId("reason-dialog-confirm").click();
    await expect(page.getByText(`${t.rfq} removed`)).toBeVisible();
    await expect(page.getByTestId("trade-status")).toContainText("Removed");
    await expect(page.getByTestId("removed-reason")).toHaveText(reason);
    await expect(page.getByTestId("remove-rfq")).toHaveCount(0);
    const row = await db.rfq.findFirstOrThrow({ where: { publicId: t.rfq }, select: { status: true, removedReason: true } });
    expect(row).toEqual({ status: "removed", removedReason: reason });
    expect(await auditRows("rfq.removed", { entityPublicId: t.rfq })).toHaveLength(1);

    // The status filter finds it as Removed.
    await open(page, "/admin/rfqs");
    await pick(page, "Status", "Removed");
    await page.getByTestId("apply-filters").click();
    await page.getByTestId("trade-search").fill(t.tok);
    await page.getByTestId("trade-search-submit").click();
    await loaded(page);
    await expect(rowOf(page, t.rfq)).toContainText("Removed");
    await checkPage(page);
  });

  test("@WF-067 quotations: list, detail with terms and source; moderator flags and clears only", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(150_000);
    const t = await trade({ quotation: true });
    await staffPage(page, ["moderator"]);
    await open(page, `/admin/quotations?q=${t.tok}`);
    await expect(page.getByTestId("trade-tabs").getByRole("link", { name: "Quotations" })).toHaveAttribute("aria-current", "page");
    await expect(rowOf(page, t.quotation!)).toContainText("Submitted");
    await expect(rowOf(page, t.quotation!)).toContainText("$2,900.00");
    await checkPage(page);
    await shown(page.getByTestId(`inspect-${t.quotation}`)).click();
    await loaded(page);
    await expect(page.getByTestId("quotation-terms")).toContainText(`Natural jute ${t.tok}`);
    await expect(page.getByRole("link", { name: t.rfq })).toHaveAttribute("href", `/admin/rfqs/${t.rfq}`);
    // Moderator: Flag / Clear Flag only (CTO D6); no assign, notes form, remove or suspend.
    for (const id of ["assign-panel", "note-add", "remove-rfq", "suspend-buyer", "escalate"]) {
      await expect(page.getByTestId(id)).toHaveCount(0);
    }
    await page.getByTestId("trade-flag").click();
    const dialog = page.getByRole("dialog");
    await pick(page, "Reason", "Abusive", dialog);
    await dialog.getByTestId("flag-dialog-confirm").click();
    await expect(page.getByText(`${t.quotation} flagged`)).toBeVisible();
    await expect(page.getByTestId("trade-flag-item").first()).toHaveAttribute("data-flag-status", "open");
    await page.getByTestId("trade-clear-flag").click();
    await page.getByTestId("clear-dialog-confirm").click();
    await expect(page.getByTestId("trade-flag-item").first()).toHaveAttribute("data-flag-status", "dismissed");
    await checkPage(page);
  });

  test("@WF-067 role matrix: actions only for roles that hold them; Finance denied", async ({ browser }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(240_000);
    const t = await trade();
    const expectations: { roles: StaffRole[]; flag: boolean; manage: boolean; suspend: boolean }[] = [
      { roles: ["super_admin"], flag: true, manage: true, suspend: true },
      { roles: ["operations"], flag: true, manage: true, suspend: true },
      { roles: ["moderator"], flag: true, manage: false, suspend: false },
      { roles: ["verification"], flag: false, manage: false, suspend: false },
      { roles: ["disputes"], flag: false, manage: false, suspend: false },
    ];
    for (const e of expectations) {
      const page = await rolePage(browser, e.roles);
      await open(page, `/admin/rfqs/${t.rfq}`);
      await expect(page.getByTestId("trade-detail-rfq"), e.roles.join()).toBeVisible();
      await expect(page.getByTestId("trade-flag"), `${e.roles} flag`).toHaveCount(e.flag ? 1 : 0);
      await expect(page.getByTestId("assign-panel"), `${e.roles} assign`).toHaveCount(e.manage ? 1 : 0);
      await expect(page.getByTestId("note-add"), `${e.roles} note`).toHaveCount(e.manage ? 1 : 0);
      await expect(page.getByTestId("remove-rfq"), `${e.roles} remove`).toHaveCount(e.manage ? 1 : 0);
      await expect(page.getByTestId("suspend-buyer"), `${e.roles} suspend`).toHaveCount(e.suspend ? 1 : 0);
      // FF_TRADE_ESCALATION on (B-75 approved D-31): Escalate Case for the roles that manage trade (ATRD-08).
      await expect(page.getByTestId("escalate"), `${e.roles} escalate`).toHaveCount(e.manage ? 1 : 0);
      await page.context().close();
    }

    // B-46 (approved D-31, FF_SUPPORT_NO_ADMIN_CONSOLE): a support-only user holds no Admin console.
    const sup = await rolePage(browser, ["support"]);
    await sup.goto(`/admin/rfqs/${t.rfq}`);
    await ready(sup);
    await expectSupportConsoleOnly(sup);
    await expect(sup.getByTestId("trade-detail-rfq")).toHaveCount(0);
    await sup.context().close();

    // Finance holds no trade key: every page is permission-denied and the API answers 403.
    const fin = await rolePage(browser, ["finance"]);
    for (const path of ["/admin/inquiries", "/admin/rfqs", "/admin/quotations", `/admin/rfqs/${t.rfq}`]) {
      await fin.goto(path);
      await expect(fin.getByTestId("page-permission-denied"), path).toBeVisible();
      await expect(fin.getByTestId("trade-filters")).toHaveCount(0);
    }
    await checkPage(fin);
    expect((await fin.request.get("/api/v1/admin/rfqs")).status()).toBe(403);
    await fin.context().close();
  });

  test("@WF-067 error state: a failed list load shows Try Again and recovers", async ({ page }) => {
    await staffPage(page, ["operations"]);
    let fail = true;
    await page.route("**/api/v1/admin/quotations?**", (route) =>
      fail ? route.fulfill({ status: 500, contentType: "application/json", body: JSON.stringify({ error: { code: "INTERNAL", message: "x", requestId: "req-e2e-067" } }) }) : route.continue(),
    );
    await page.goto("/admin/quotations");
    await ready(page);
    const err = page.getByTestId("load-error");
    await expect(err).toBeVisible();
    await expect(err).toContainText("We couldn't load the quotation list");
    await checkPage(page);
    fail = false;
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByTestId("load-error")).toHaveCount(0);
    await loaded(page);
    await expect(page.getByTestId("trade-search")).toBeVisible();
  });
});

/** A new browser context with a 2FA-verified staff session (the role matrix needs one session per role). */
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

// ---- B-70 hold with B-71 quotation threads (FF_TRADE_HOLD + FF_RFQ_MESSAGES; approved D-31) ------------------------

test.describe("@WF-067 held quotation-thread messages (B-70 edge d)", () => {
  test("@WF-067 a held message lists its quotation first with the held signal; Release delivers it to the buyer", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.skip(!(await flagOn("FF_TRADE_HOLD")), FLAG_OFF("FF_TRADE_HOLD"));
    test.skip(!(await flagOn("FF_RFQ_MESSAGES")), FLAG_OFF("FF_RFQ_MESSAGES"));
    test.setTimeout(180_000);
    const plain = await trade({ quotation: true });
    const t = await trade({ quotation: true });
    const kw = `wire${t.tok}`;
    const rule = await db.flagRule.create({
      data: { name: `Hold ${kw}`, target: "message", action: "hold", conditions: { matchType: "keyword_any", config: { keywords: [kw] } }, severity: "high" },
    });
    try {
      const q = await db.quotation.findFirstOrThrow({
        where: { publicId: t.quotation!, parentQuotationId: null },
        select: { supplier: { select: { memberships: { select: { user: { select: { email: true } } }, take: 1 } } } },
      });
      const supplier = await apiSession(q.supplier.memberships[0]!.user.email);
      const body = `Pay by ${kw} to our own account (fictional).`;
      const sent = await supplier.post(`/api/v1/supplier/quotations/${t.quotation}/messages`, {
        headers: { "idempotency-key": randomUUID() },
        data: { body },
      });
      expect(sent.status(), await sent.text()).toBe(201);
      await supplier.dispose();
      const buyerEmail = (await db.user.findUniqueOrThrow({ where: { id: t.buyerUserId }, select: { email: true } })).email;
      const buyer = await apiSession(buyerEmail);
      const before = (await (await buyer.get(`/api/v1/buyer/quotations/${t.quotation}/messages`)).json()) as { items: { body: string }[] };
      expect(before.items.map((m) => m.body)).not.toContain(body);

      await staffPage(page, ["operations"]);
      // Held first (B-70): the held quotation sorts before the newer one without a held message.
      await open(page, `/admin/quotations?q=${t.tok}`);
      await expect(rowOf(page, t.quotation!).locator('[data-signal="held"]')).toBeVisible();
      await open(page, "/admin/quotations");
      const ids = await page.locator('[data-testid^="inspect-QT-"]:visible').evaluateAll((els) =>
        els.map((e) => (e.getAttribute("data-testid") ?? "").replace("inspect-", "")),
      );
      expect(ids.indexOf(t.quotation!)).toBeGreaterThanOrEqual(0);
      if (ids.includes(plain.quotation!)) expect(ids.indexOf(t.quotation!)).toBeLessThan(ids.indexOf(plain.quotation!));

      await shown(page.getByTestId(`inspect-${t.quotation}`)).click();
      await loaded(page);
      const held = page.getByTestId("held-message");
      await expect(held).toHaveCount(1, { timeout: 15_000 });
      await expect(held).toContainText(body);
      await checkPage(page);
      await held.getByTestId("release-held-message").click();
      const dlg = page.getByRole("alertdialog", { name: "Release this message?" });
      await dlg.getByRole("button", { name: "Release" }).click();
      await expect(page.getByText("Message released")).toBeVisible();
      await expect(page.getByTestId("held-message")).toHaveCount(0);
      const after = (await (await buyer.get(`/api/v1/buyer/quotations/${t.quotation}/messages`)).json()) as { items: { body: string }[] };
      expect(after.items.map((m) => m.body)).toContain(body);
      await buyer.dispose();
    } finally {
      await db.flagRule.update({ where: { id: rule.id }, data: { enabled: false } });
    }
  });
});
