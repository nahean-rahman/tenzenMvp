// WF-072 / WF-106 dispute list and case board, WF-073 / WF-107 dispute detail and case actions, WF-108 mediation and
// WF-109 resolution (`/admin/disputes`, `/admin/disputes/:id`, T5-21; spec 06 §12, scope §1, CTO D3 / D7 / D13;
// ADSP-01…12, PAY-04; BR-DSP-07…11, BR-PAY-04, BR-FIN-11, BR-NOT-12). Covers:
// - list and board: search by name token, status tabs with counts, owner / escalated filters, empty state with Clear
//   Filters, board columns; claim masked for Operations and Support, shown to Disputes; denied for Moderator and
//   Verification (page + 403) and for a buyer session;
// - the whole case as a Disputes staff member: assign (to a named Disputes colleague), start investigation, request
//   information from the supplier (party named), the supplier answers on its case page (info-requested banner), staff
//   resume, escalate (once; B-96 off → no picker), mediation thread with a public message and an internal note the
//   parties never see, record the resolution (partial refund, refund > order total refused) with the confirm dialog,
//   then close; every step audited;
// - the payment dispute hold: the payment leaves the clearance queue's eligible view when the dispute opens (blocked,
//   held by the dispute) and is eligible again once it is resolved (BR-PAY-04, BR-DSP-11, CTO D2/D3); with two open
//   disputes on one order, resolving one keeps the hold;
// - BR-NOT-12 notices (info request: the named party; resolution: buyer, supplier in-app + e-mail, Disputes staff);
// - view-only roles (Operations, Finance, Support) see no case actions and get 403 from every write; spec 10 states
//   (loading, error with Try Again, not found). Runs at every project width.
import { expect, test, type Browser, type Page } from "@playwright/test";
import type { StaffRole } from "@tenzen/shared";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { NEEDS_DB, NEEDS_STAFF_FIXTURE, REMOTE, STAFF_FIXTURE_AVAILABLE } from "../remote";
import { releaseStaffFixtures } from "../auth/staff-api";
import { loaded, ready, shown, staffPage } from "./fixtures";
import {
  auditOf,
  disputeOrder,
  disputeRow,
  disputeWorld,
  emailsTo,
  namedStaff,
  newActorPage,
  noticeTypes,
  noticesOf,
  openDisputeApi,
  orderRow,
  pagePost,
  partyGet,
  partyPage,
  paymentRow,
} from "./dispute-fixtures";
import { pdfFile, pngFile } from "../supplier/helpers";

// T6-17: TSUP-04 removes this worker's staff fixture namespaces (no-op without the test-support API).
test.afterAll(async () => releaseStaffFixtures());

test.beforeEach(() => {
  test.skip(!STAFF_FIXTURE_AVAILABLE, NEEDS_STAFF_FIXTURE);
});

async function open(page: Page, path: string) {
  await page.goto(path);
  await ready(page);
  await loaded(page);
}

async function checkPage(page: Page) {
  await expectNoHorizontalOverflow(page);
  await expectNoAxeViolations(page);
}

async function rolePage(browser: Browser, roles: StaffRole[]) {
  const page = await newActorPage(browser);
  await staffPage(page, roles);
  return page;
}

const status = (page: Page) => page.getByTestId("dispute-status");

/** PAY-04 clearance queue ids for one view, filtered to the test's token. */
async function queue(finance: Page, view: "eligible" | "blocked", tok: string) {
  const res = await finance.request.get(
    `/api/v1/admin/finance/clearance-queue?view=${view}&q=${tok}`,
  );
  expect(res.status()).toBe(200);
  const body = (await res.json()) as {
    items: { id: string; status: string; hold: { source: string; disputeIds?: string[] } | null }[];
  };
  return body.items;
}

/** Confirm a TextActionDialog (fill its text when given). */
async function confirmDialog(page: Page, testId: string, text?: string) {
  const dialog = page.getByTestId(testId);
  await expect(dialog).toBeVisible();
  if (text !== undefined) await page.getByTestId(`${testId}-text`).fill(text);
  await page.getByTestId(`${testId}-confirm`).click();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
}

test.describe("@WF-072 @WF-106 dispute list and case board", () => {
  test("@WF-072 @WF-106 search, tabs, filters, board, empty state; claim masked for Operations; denied roles", async ({
    page,
    browser,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(180_000);
    const w = await disputeWorld();
    const a = await disputeOrder(w, "delivered", { payment: "pending_clearance" });
    const b = await disputeOrder(w, "in_transit", { payment: "received" });
    const idA = await openDisputeApi(w.buyer.owner, "buyer", a.orderId, {
      category: "damaged",
      amountClaimedMinor: 75_000,
    });
    const idB = await openDisputeApi(w.supplier.owner, "supplier", b.orderId, {
      category: "payment_issue",
    });

    await staffPage(page, ["disputes"]);
    await open(page, `/admin/disputes?q=${w.tok}`);
    await expect(page.getByRole("heading", { level: 1, name: "Dispute Management" })).toBeVisible();
    await expect(page.getByTestId("dispute-search")).toHaveValue(w.tok);
    await expect(shown(page.getByTestId(`dispute-link-${idA}`))).toBeVisible();
    await expect(shown(page.getByTestId(`dispute-link-${idB}`))).toBeVisible();
    await expect(shown(page.getByTestId(`dispute-link-${idA}`))).toHaveAttribute(
      "href",
      `/admin/disputes/${idA}`,
    );
    // Search by DSP- and ORD- id (only that case).
    for (const q of [idB, b.orderId]) {
      const r = await page.request.get(`/api/v1/admin/disputes?q=${q}`);
      expect(r.status()).toBe(200);
      expect(
        ((await r.json()) as { items: { id: string }[] }).items.map((i) => i.id),
        q,
      ).toEqual([idB]);
    }
    const tabs = page.getByTestId("dispute-status-tabs");
    await expect(tabs.getByRole("link", { name: /^All\s*2$/ })).toBeVisible();
    await expect(tabs.getByRole("link", { name: /^Open\s*2$/ })).toBeVisible();
    await expect(tabs.getByRole("link", { name: /^Resolved\s*0$/ })).toBeVisible();
    // Disputes holds admin.finance.amounts.view: the claim is unmasked (shown on the board card below; the list's
    // card layout shows three fields only).
    const listed = await page.request.get(`/api/v1/admin/disputes?q=${w.tok}`);
    expect(
      (
        (await listed.json()) as {
          items: { id: string; masked: boolean; amountAtStake: unknown }[];
        }
      ).items.find((i) => i.id === idA),
    ).toMatchObject({
      masked: false,
      amountAtStake: { amountMinor: 75_000, currency: "USD" },
    });
    await checkPage(page);

    // Filters: Unassigned (both), Escalated only (none) → empty state with Clear Filters.
    await page.getByRole("combobox", { name: "Owner" }).click();
    await page.getByRole("option", { name: "Unassigned" }).click();
    await page.getByTestId("apply-filters").click();
    await loaded(page);
    await expect(shown(page.getByTestId(`dispute-link-${idA}`))).toBeVisible();
    await page.getByRole("checkbox", { name: "Escalated only" }).click();
    await page.getByTestId("apply-filters").click();
    await loaded(page);
    await expect(shown(page.getByText("No disputes match this view"))).toBeVisible();
    await checkPage(page);
    await shown(page.getByTestId("clear-filters")).click();
    await loaded(page);
    await expect(page.getByTestId("dispute-search")).toHaveValue("");

    // Status tab via the URL: Investigating has none of ours.
    await open(page, `/admin/disputes?status=investigating&q=${w.tok}`);
    await expect(shown(page.getByText("No disputes match this view"))).toBeVisible();

    // WF-106 board: same data grouped by status.
    await open(page, `/admin/disputes?view=board&q=${w.tok}`);
    await expect(page.getByRole("heading", { level: 1, name: "Dispute Case Board" })).toBeVisible();
    await expect(
      page.getByTestId("board-column-open").getByTestId(`board-card-${idA}`),
    ).toBeVisible();
    await expect(
      page.getByTestId("board-column-open").getByTestId(`board-card-${idB}`),
    ).toBeVisible();
    await expect(page.getByTestId("board-column-closed")).toContainText("No cases.");
    await expect(page.getByTestId(`board-card-${idA}`)).toContainText("Damaged");
    await expect(page.getByTestId(`board-card-${idA}`)).toContainText("$750.00");
    await checkPage(page);
    await open(page, `/admin/disputes?view=board&q=zz${w.tok}nomatch`);
    await expect(shown(page.getByText("No disputes match these filters"))).toBeVisible();

    // Operations and Support view the queue with the claim masked (BR-FIN-11).
    for (const role of ["operations", "support"] as const) {
      const p = await rolePage(browser, [role]);
      await open(p, `/admin/disputes?q=${w.tok}`);
      await expect(shown(p.getByTestId(`dispute-link-${idA}`))).toBeVisible();
      // UX-10: a Support agent's breadcrumb leads back to the Support console; Operations has no such crumb.
      const crumb = p.getByTestId("dispute-support-breadcrumb");
      if (role === "support") {
        await expect(crumb.getByRole("link", { name: "Support console" })).toHaveAttribute("href", "/support");
        // UX-M6-5: the crumb uses the sidebar's name for the list, the heading stays the wireframe's.
        await expect(crumb.getByRole("listitem").last()).toHaveText("Disputes");
      } else await expect(crumb).toHaveCount(0);
      await open(p, `/admin/disputes?view=board&q=${w.tok}`);
      await expect(p.getByTestId(`board-card-${idA}`).locator("[data-masked]")).toBeVisible();
      await expect(p.getByText("$750.00")).toHaveCount(0);
      const api = await p.request.get(`/api/v1/admin/disputes?q=${w.tok}`);
      expect(api.status()).toBe(200);
      const items = (
        (await api.json()) as { items: { id: string; masked: boolean; amountAtStake: unknown }[] }
      ).items;
      expect(items.find((i) => i.id === idA)).toMatchObject({ masked: true, amountAtStake: null });
      await p.context().close();
    }

    // Moderator and Verification hold no admin.disputes.view: denied page and 403.
    for (const role of ["moderator", "verification"] as const) {
      const p = await rolePage(browser, [role]);
      await open(p, "/admin/disputes");
      await expect(p.getByTestId("page-permission-denied")).toBeVisible();
      await open(p, `/admin/disputes/${idA}`);
      await expect(p.getByTestId("page-permission-denied")).toBeVisible();
      expect((await p.request.get("/api/v1/admin/disputes")).status()).toBe(403);
      expect((await p.request.get(`/api/v1/admin/disputes/${idA}`)).status()).toBe(403);
      await p.context().close();
    }

    // A buyer session never reaches the staff API.
    const buyer = await partyPage(browser, w.buyer.owner);
    const r = await buyer.request.get(`/api/v1/admin/disputes/${idA}`);
    expect([401, 403]).toContain(r.status());
    await buyer.context().close();
  });

  test("@WF-072 loading, then a load error with Try Again that recovers", async ({ page }) => {
    await staffPage(page, ["disputes"]);
    let fail = true;
    let gate: () => void = () => {};
    const held = new Promise<void>((r) => (gate = r));
    await page.route(/\/api\/v1\/admin\/disputes\?/, async (route) => {
      if (route.request().method() !== "GET" || !fail) return route.fallback();
      await held;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          error: { code: "INTERNAL_ERROR", message: "boom", requestId: "req_e2e_dsp_list" },
        }),
      });
    });
    await page.goto("/admin/disputes");
    await ready(page);
    await expect(page.getByTestId("page-loading").first()).toBeVisible();
    gate();
    const err = page.getByTestId("load-error").first();
    await expect(err).toContainText("req_e2e_dsp_list");
    await checkPage(page);
    fail = false;
    await err.getByRole("button", { name: "Try Again" }).click();
    await loaded(page);
    await expect(page.getByTestId("load-error")).toHaveCount(0);
    await expect(page.getByTestId("dispute-filters")).toBeVisible();
  });
});

test.describe("@WF-073 @WF-107 @WF-108 @WF-109 dispute case actions", () => {
  test("@WF-073 @WF-107 @WF-108 @WF-109 assign → investigate → request info → party answers → resume → escalate → partial refund → close; hold applied and released", async ({
    page,
    browser,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(300_000);
    const w = await disputeWorld();
    const { orderId, payment } = await disputeOrder(w, "delivered", {
      payment: "pending_clearance",
      eligibleAt: new Date(Date.now() - 3_600_000),
    });
    const finance = await rolePage(browser, ["finance"]);
    // Before the dispute: the payment is in the eligible view (CTO D2 predicate).
    expect((await queue(finance, "eligible", w.tok)).map((i) => i.id)).toEqual([payment!.id]);

    const id = await openDisputeApi(w.buyer.owner, "buyer", orderId, {
      category: "quality_not_as_described",
      description: "Bags are 380 gsm instead of the agreed 450 gsm (fictional).",
      amountClaimedMinor: 90_000,
    });
    const row = await disputeRow(id);
    // Opening holds the payment: out of the eligible view, into the blocked view, held by this dispute.
    expect(await queue(finance, "eligible", w.tok)).toEqual([]);
    const blocked = await queue(finance, "blocked", w.tok);
    expect(blocked.map((i) => i.id)).toEqual([payment!.id]);
    expect(blocked[0]!.status).toBe("on_hold");
    expect(blocked[0]!.hold).toMatchObject({ source: "dispute", disputeIds: [id] });
    const clear = await pagePost(
      finance,
      `/api/v1/admin/finance/payments/${payment!.id}/clear`,
      {},
    );
    expect(clear.status).toBe(409);

    const me = await namedStaff(page, ["disputes"], `Dina Case ${w.tok.slice(0, 6)} (fictional)`);
    const colleague = await namedStaff(
      await newActorPage(browser),
      ["disputes"],
      `Farid Case ${w.tok.slice(0, 6)} (fictional)`,
    );
    await open(page, `/admin/disputes/${id}`);
    await expect(page).toHaveTitle(new RegExp(`${id} \\| Disputes`));
    await expect(page.getByRole("heading", { level: 1, name: id })).toBeVisible();
    await expect(status(page)).toContainText("Open");
    await expect(page.getByTestId("dispute-claim")).toContainText("$900.00");
    await expect(page.getByTestId("dispute-clearance-held")).toContainText("$2,500.00");
    await expect(page.getByTestId("dispute-payment")).toContainText("Held by an open dispute");
    await expect(page.getByTestId("dispute-owner")).toContainText("Unassigned");
    await expect(page.getByTestId("action-request-info")).toHaveCount(0);
    await expect(page.getByTestId("action-close")).toHaveCount(0);
    await checkPage(page);

    // Resolution tab before investigating: nothing to record yet.
    await open(page, `/admin/disputes/${id}?tab=resolution`);
    await expect(page.getByTestId("resolve-unavailable")).toContainText("Start the investigation");
    await expect(page.getByTestId("dispute-notices")).toContainText("Disputes team");
    await open(page, `/admin/disputes/${id}`);

    // ADSP-14 (BR-DSP-14, B-31 approved D-31, ungated): Medium by default with the 48 h first-response target; set High.
    await expect(page.getByTestId("dispute-first-response")).toContainText("Target: 48 hours from opening");
    await page.getByRole("combobox", { name: "Priority" }).click();
    await page.getByRole("option", { name: "High", exact: true }).click();
    await expect(page.getByRole("region", { name: "Notifications" }).getByText("Priority set to High")).toBeVisible();
    expect((await disputeRow(id)).priority).toBe("high");

    // ADSP-03 assign to a named colleague.
    await page.getByTestId("action-assign").click();
    const assign = page.getByTestId("assign-dialog");
    await expect(assign).toBeVisible();
    await page.getByRole("dialog").getByRole("combobox", { name: "Owner" }).click();
    await page.getByRole("option", { name: colleague.name }).click();
    await page.getByTestId("assign-dialog-confirm").click();
    await expect(page.getByTestId("dispute-owner")).toContainText(colleague.name);
    await expect(page.getByTestId("action-assign")).toHaveText("Reassign Owner"); // UX-11: verb + object

    // ADSP-04 start investigation (optional note).
    await page.getByTestId("action-start").click();
    await confirmDialog(page, "start-dialog", "Asked both sides for photos (fictional).");
    await expect(status(page)).toContainText("Investigating");

    // ADSP-05 request information: a party must be named.
    await page.getByTestId("action-request-info").click();
    await page
      .getByTestId("request-info-dialog-text")
      .fill("Please upload the lab GSM test report for lot 7 (fictional).");
    await page.getByTestId("request-info-dialog-confirm").click();
    await expect(page.getByTestId("request-info-dialog-error")).toHaveText("Choose who to ask.");
    await page.getByRole("radio", { name: new RegExp(`^Supplier`) }).click();
    await page.getByTestId("request-info-dialog-confirm").click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(status(page)).toContainText("Waiting");
    await expect(page.getByTestId("dispute-status-rail")).toContainText("The supplier");
    await checkPage(page);
    // The named party gets the notice (in-app + e-mail); the other party in-app.
    await expect
      .poll(async () =>
        (await noticesOf(id, w.supplier.owner.id)).some(
          (n) => n.type === "dispute.updated_supplier",
        ),
      )
      .toBe(true);
    expect(await noticeTypes(id, w.buyer.owner.id)).toContain("dispute.updated_buyer");

    // The supplier answers on its case page (WF-105 case view): banner, reply, evidence.
    const sup = await partyPage(browser, w.supplier.owner);
    await sup.goto(`/supplier/orders/${orderId}/dispute?case=${id}`);
    await ready(sup);
    await expect(sup.getByTestId("info-requested")).toContainText(
      "Tenzen needs more information from you",
    );
    await expect(sup.getByTestId("dispute-thread").locator("[data-case-thread]")).toContainText(
      "lab GSM test report",
    );
    await sup
      .getByTestId("dispute-composer-body")
      .fill("Lab report attached: 452 gsm average across 10 samples (fictional).");
    await sup.getByTestId("dispute-composer-send").click();
    await expect(sup.getByTestId("dispute-composer-body")).toHaveValue("");
    await expect(sup.getByTestId("dispute-thread").locator("[data-case-thread]")).toContainText(
      "452 gsm average",
    );
    await sup
      .getByTestId("evidence-form")
      .locator('input[type="file"]')
      .setInputFiles(pngFile("gsm-lab-report.png"));
    await expect(
      sup.getByTestId("evidence-form-upload-list").locator('li[data-status="done"]'),
    ).toHaveCount(1, { timeout: 20_000 });
    await sup.getByTestId("evidence-form-submit").click();
    await expect(sup.getByTestId("dispute-evidence")).toContainText("Evidence (1)");
    await checkPage(sup);
    // FF_DISPUTE_PARTY_RESUME is off (B-31): a party reply does not move the case; staff resume it.
    expect((await disputeRow(id)).status).toBe("waiting_info");
    // The buyer sees whom Tenzen is waiting for.
    const buyer = await partyPage(browser, w.buyer.owner);
    await buyer.goto(`/buyer/orders/${orderId}/dispute?case=${id}`);
    await ready(buyer);
    await expect(buyer.getByText("Waiting for information from the supplier")).toBeVisible();
    await expect(buyer.getByTestId("info-requested")).toHaveCount(0);
    await expect(buyer.getByTestId("dispute-thread").locator("[data-case-thread]")).toContainText(
      "452 gsm average",
    );
    // Evidence from the other side is readable by the buyer and staff (UPL-05, D15), not by another company.
    const partyCase = (await (await buyer.request.get(`/api/v1/buyer/disputes/${id}`)).json()) as {
      evidence: { side: string; file: { contentUrl: string } | null }[];
    };
    const supplierFile = partyCase.evidence.find((e) => e.side === "supplier")?.file;
    expect(supplierFile?.contentUrl).toBeTruthy();
    expect((await buyer.request.get(supplierFile!.contentUrl)).status()).toBe(200);
    expect((await page.request.get(supplierFile!.contentUrl)).status()).toBe(200);
    expect((await partyGet(w.otherBuyer.owner, supplierFile!.contentUrl)).status).toBe(404);
    // Notices deep-link to each workspace's case page.
    const links = async (userId: string) => (await noticesOf(id, userId)).map((n) => n.link);
    expect(await links(w.buyer.owner.id)).toContain(`/buyer/orders/${orderId}/dispute?case=${id}`);
    expect(await links(w.supplier.owner.id)).toContain(
      `/supplier/orders/${orderId}/dispute?case=${id}`,
    );
    expect(await links(w.disputesStaff.id)).toContain(`/admin/disputes/${id}`);

    // WF-108 mediation: the party reply is in the thread; a public message and an internal note.
    await open(page, `/admin/disputes/${id}?tab=mediation`);
    const med = page.getByTestId("dispute-mediation");
    await expect(med.locator("[data-case-thread]")).toContainText("452 gsm average");
    await page
      .getByTestId("staff-composer-body")
      .fill("Thanks, we are comparing both lab reports (fictional).");
    await page.getByTestId("staff-composer-send").click();
    await expect(page.getByTestId("staff-composer-body")).toHaveValue("");
    await expect(med.locator("[data-case-thread]")).toContainText(
      "we are comparing both lab reports",
    );
    const buyerNotices = async () => (await noticesOf(id, w.buyer.owner.id)).length;
    await expect.poll(buyerNotices).toBeGreaterThan(0);
    const beforeNote = await buyerNotices();
    await page.getByTestId("staff-composer-internal").getByRole("checkbox").click();
    await page
      .getByTestId("staff-composer-body")
      .fill(`Internal: supplier report looks credible ${w.tok} (fictional).`);
    await expect(page.getByTestId("staff-composer-send")).toHaveText("Add Internal Note");
    await page.getByTestId("staff-composer-send").click();
    await expect(page.getByTestId("staff-composer-body")).toHaveValue("");
    await expect(med.locator("[data-case-thread]")).toContainText(
      `supplier report looks credible ${w.tok}`,
    );
    // An internal note notifies nobody (scope §8).
    expect(await buyerNotices()).toBe(beforeNote);
    await checkPage(page);
    await open(page, `/admin/disputes/${id}`);
    await expect(page.getByTestId("dispute-internal-notes")).toContainText(
      `supplier report looks credible ${w.tok}`,
    );
    // Parties see the public message, never the internal note (BR-DSP-07).
    await buyer.reload();
    await ready(buyer);
    await expect(buyer.getByTestId("dispute-thread").locator("[data-case-thread]")).toContainText(
      "we are comparing both lab reports",
    );
    await expect(buyer.getByText(`supplier report looks credible ${w.tok}`)).toHaveCount(0);
    const partyApi = await buyer.request.get(`/api/v1/buyer/disputes/${id}`);
    expect(JSON.stringify(await partyApi.json())).not.toContain(`credible ${w.tok}`);

    // ADSP-06 resume, ADSP-07 escalate (once; status unchanged).
    await page.getByTestId("action-resume").click();
    await confirmDialog(page, "resume-dialog", "Lab report received (fictional).");
    await expect(status(page)).toContainText("Investigating");
    // ADSP-12 staff evidence.
    await page
      .getByTestId("evidence-form")
      .locator('input[type="file"]')
      .setInputFiles(pdfFile("third-party-inspection.pdf"));
    await expect(
      page.getByTestId("evidence-form-upload-list").locator('li[data-status="done"]'),
    ).toHaveCount(1, { timeout: 20_000 });
    await page
      .getByTestId("evidence-form-note")
      .fill("Independent inspection, 10 samples (fictional).");
    await page.getByTestId("evidence-form-submit").click();
    await expect(page.getByTestId("dispute-evidence")).toContainText("Evidence (2)");
    await page.getByTestId("action-escalate").click();
    await confirmDialog(
      page,
      "escalate-dialog",
      "Claim close to the order value; needs a second opinion (fictional).",
    );
    await expect(page.getByTestId("dispute-escalated")).toBeVisible();
    await expect(page.getByTestId("dispute-escalation")).toContainText(me.name);
    await expect(page.getByTestId("action-escalate")).toHaveCount(0);
    await expect(status(page)).toContainText("Investigating");
    const again = await pagePost(page, `/api/v1/admin/disputes/${id}/escalate`, {
      reason: "Twice (fictional)",
    });
    expect(again.status).toBe(409);

    // WF-109 resolution: partial refund, refund above the order total refused, confirm, outcome.
    await page.getByTestId("action-resolve").click();
    await expect(page).toHaveURL(new RegExp(`/admin/disputes/${id}\\?tab=resolution$`));
    await loaded(page);
    const form = page.getByTestId("resolve-form");
    await page.getByTestId("resolve-submit").click();
    await expect(page.getByTestId("resolve-error")).toHaveText("Check the highlighted fields.");
    await expect(form.getByText("Choose a decision.")).toBeVisible();
    await form.getByRole("radio", { name: "Partial refund" }).click();
    await page.getByTestId("resolve-refund").fill("2600.00");
    await page
      .getByTestId("resolve-notes")
      .fill("Weight below spec on 2 of 10 samples; partial refund agreed (fictional).");
    await page.getByTestId("resolve-submit").click();
    await expect(form.getByText("The refund can't be more than the order total.")).toBeVisible();
    await page.getByTestId("resolve-refund").fill("400.00");
    await page.getByTestId("resolve-submit").click();
    const confirm = page.getByRole("alertdialog", { name: `Resolve ${id}?` });
    await expect(confirm).toContainText("Partial refund");
    await expect(confirm).toContainText("$400.00");
    await checkPage(page);
    await page.getByTestId("resolve-confirm").click();
    const outcome = page.getByTestId("dispute-outcome");
    await expect(outcome).toBeVisible();
    await expect(page.getByTestId("dispute-decision")).toContainText("Partial refund");
    await expect(page.getByTestId("dispute-refund")).toContainText("$400.00");
    await expect(outcome).toContainText(me.name);
    await expect(status(page)).toContainText("Resolved");
    await checkPage(page);

    // Hold released (BR-DSP-11): payment back to pending clearance and eligible again; order flag cleared.
    const released = await paymentRow(payment!.id);
    expect([released.status, released.holdSource]).toEqual(["pending_clearance", null]);
    expect((await orderRow(orderId)).hasOpenDispute).toBe(false);
    expect((await queue(finance, "eligible", w.tok)).map((i) => i.id)).toEqual([payment!.id]);
    expect(await queue(finance, "blocked", w.tok)).toEqual([]);
    expect(await auditOf(payment!.id)).toEqual(["payment.on_hold", "payment.released"]);
    const resolved = await disputeRow(id);
    expect([resolved.decision, resolved.refundAmountMinor]).toEqual(["partial_refund", 40_000n]);

    // BR-NOT-12 resolution notices: both parties in-app + e-mail, Disputes staff in-app.
    await expect.poll(() => noticeTypes(id, w.buyer.owner.id)).toContain("dispute.resolved_buyer");
    expect(await noticeTypes(id, w.supplier.owner.id)).toContain("dispute.resolved_supplier");
    expect(await noticeTypes(id, w.disputesStaff.id)).toContain("dispute.resolved_staff");
    await expect
      .poll(async () =>
        (await emailsTo(w.buyer.owner.email, id)).some((m) => /resolved/i.test(m.subject)),
      )
      .toBe(true);

    // The parties see the decision on their case page.
    await buyer.reload();
    await ready(buyer);
    await expect(buyer.getByTestId("dispute-outcome")).toContainText("Partial refund");
    await expect(buyer.getByTestId("dispute-outcome")).toContainText("$400.00");
    await expect(buyer.getByTestId("dispute-outcome")).toContainText("partial refund agreed");
    await expect(buyer.getByTestId("auto-close-note")).toBeVisible();
    await expect(buyer.getByTestId("evidence-form")).toHaveCount(0);
    await checkPage(buyer);

    // ADSP-09 close.
    await open(page, `/admin/disputes/${id}`);
    const beforeClose = await buyerNotices();
    await page.getByTestId("action-close").click();
    await confirmDialog(page, "close-dialog", "Refund recorded by Finance (fictional).");
    await expect(status(page)).toContainText("Closed");
    // The close is a status change: the parties are told (BR-NOT-12 "updated").
    await expect.poll(buyerNotices).toBeGreaterThan(beforeClose);
    await expect(page.getByTestId("no-actions")).toHaveText("This dispute is closed.");
    await sup.reload();
    await ready(sup);
    await expect(sup.getByTestId("dispute-composer")).toHaveCount(0);
    await expect(
      sup.getByText("This dispute is closed. The conversation is read only."),
    ).toBeVisible();
    expect((await pagePost(page, `/api/v1/admin/disputes/${id}/close`, {})).status).toBe(409);

    expect(await auditOf(row.id)).toEqual([
      "dispute.opened",
      "dispute.assigned",
      "dispute.investigation_started",
      "dispute.info_requested",
      "dispute.message_posted",
      "dispute.evidence_added",
      "dispute.message_posted",
      "dispute.internal_note_added",
      "dispute.resumed",
      "dispute.evidence_added",
      "dispute.escalated",
      "dispute.resolved",
      "dispute.closed",
    ]);
    for (const p of [finance, sup, buyer]) await p.context().close();
  });

  test("@WF-073 @WF-109 two open disputes on one order: resolving one keeps the hold; full refund needs an amount", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(180_000);
    const w = await disputeWorld();
    const { orderId, payment } = await disputeOrder(w, "delivered", {
      payment: "pending_clearance",
    });
    const first = await openDisputeApi(w.buyer.owner, "buyer", orderId, { category: "damaged" });
    const second = await openDisputeApi(w.supplier.owner, "supplier", orderId, {
      category: "payment_issue",
    });
    await staffPage(page, ["disputes"]);
    await open(page, `/admin/disputes/${first}`);
    await expect(page.getByText("Other open disputes on this order")).toBeVisible();
    await expect(page.getByRole("link", { name: second })).toHaveAttribute(
      "href",
      `/admin/disputes/${second}`,
    );

    // Resolve from Open is refused (409); refund rules (ADSP-08) are enforced on the server too.
    expect(
      (
        await pagePost(page, `/api/v1/admin/disputes/${first}/resolve`, {
          decision: "claim_rejected",
          notes: "Too early (fictional)",
        })
      ).status,
    ).toBe(409);
    for (const sid of [first, second]) {
      expect(
        (await pagePost(page, `/api/v1/admin/disputes/${sid}/start-investigation`, {})).status,
      ).toBe(200);
    }
    const noAmount = await pagePost(page, `/api/v1/admin/disputes/${first}/resolve`, {
      decision: "full_refund",
      notes: "Full refund (fictional)",
    });
    expect(noAmount.status).toBe(422);
    const tooMuch = await pagePost(page, `/api/v1/admin/disputes/${first}/resolve`, {
      decision: "full_refund",
      notes: "Full refund (fictional)",
      refundAmountMinor: 250_001,
    });
    expect(tooMuch.status).toBe(422);
    expect((await disputeRow(first)).status).toBe("investigating");

    // Full refund through the UI; the other dispute is still open, so the hold stays.
    await open(page, `/admin/disputes/${first}?tab=resolution`);
    await page.getByTestId("resolve-form").getByRole("radio", { name: "Full refund" }).click();
    await page.getByTestId("resolve-submit").click();
    await expect(
      page.getByTestId("resolve-form").getByText("Enter the refund amount."),
    ).toBeVisible();
    await page.getByTestId("resolve-refund").fill("2500.00");
    await page.getByTestId("resolve-notes").fill("All bags unusable; full refund (fictional).");
    await page.getByTestId("resolve-submit").click();
    await page.getByTestId("resolve-confirm").click();
    await expect(page.getByTestId("dispute-decision")).toContainText("Full refund");
    expect((await paymentRow(payment!.id)).status).toBe("on_hold");
    expect((await orderRow(orderId)).hasOpenDispute).toBe(true);

    // Rejecting the second claim releases the hold.
    const rejected = await pagePost(page, `/api/v1/admin/disputes/${second}/resolve`, {
      decision: "claim_rejected",
      notes: "Balance was received on time (fictional).",
    });
    expect(rejected.status).toBe(200);
    const p = await paymentRow(payment!.id);
    expect([p.status, p.holdSource]).toEqual(["pending_clearance", null]);
    expect((await orderRow(orderId)).hasOpenDispute).toBe(false);
    await open(page, `/admin/disputes/${second}?tab=resolution`);
    await expect(page.getByTestId("dispute-refund")).toHaveText(/No refund/);
    await checkPage(page);
  });

  test("@WF-073 @WF-107 @WF-109 view-only roles: no case actions, amounts masked for Operations and Support, every write 403", async ({
    browser,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(180_000);
    const w = await disputeWorld();
    const { orderId } = await disputeOrder(w, "in_transit", { payment: "received" });
    const id = await openDisputeApi(w.buyer.owner, "buyer", orderId, {
      amountClaimedMinor: 50_000,
    });
    const writes: [string, unknown][] = [
      ["start-investigation", {}],
      ["assign", { ownerId: w.disputesStaff.id }],
      ["escalate", { reason: "Not allowed (fictional)" }],
      ["messages", { body: "Not allowed (fictional)" }],
      ["resolve", { decision: "claim_rejected", notes: "Not allowed (fictional)" }],
      ["close", {}],
    ];
    for (const [role, masked] of [
      ["operations", true],
      ["finance", false],
      ["support", true],
    ] as const) {
      const p = await rolePage(browser, [role]);
      await open(p, `/admin/disputes/${id}`);
      await expect(status(p)).toContainText("Open");
      // UX-10: Support's detail breadcrumb starts at the Support console.
      const supportCrumb = p.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Support console" });
      await expect(supportCrumb).toHaveCount(role === "support" ? 1 : 0);
      // UX-M6-5: the middle crumb is "Disputes" for every role.
      await expect(
        p.getByRole("navigation", { name: "Breadcrumb" }).getByRole("link", { name: "Disputes", exact: true }),
      ).toHaveAttribute("href", "/admin/disputes");
      await expect(p.getByTestId("no-actions")).toHaveText(
        "No case actions are available to your role at this stage.",
      );
      if (masked) {
        await expect(p.getByTestId("dispute-claim").locator("[data-masked]")).toBeVisible();
        await expect(
          p.getByTestId("dispute-clearance-held").locator("[data-masked]"),
        ).toBeVisible();
      } else {
        await expect(p.getByTestId("dispute-claim")).toContainText("$500.00");
      }
      await open(p, `/admin/disputes/${id}?tab=mediation`);
      await expect(p.getByTestId("dispute-mediation")).toContainText("Read only for your role.");
      await expect(p.getByTestId("staff-composer")).toHaveCount(0);
      await open(p, `/admin/disputes/${id}?tab=resolution`);
      await expect(p.getByTestId("resolve-unavailable")).toBeVisible();
      await expect(p.getByTestId("resolve-form")).toHaveCount(0);
      await checkPage(p);
      for (const [path, data] of writes) {
        const r = await pagePost(p, `/api/v1/admin/disputes/${id}/${path}`, data);
        expect(r.status, `${role} POST ${path}`).toBe(403);
      }
      await p.context().close();
    }
    const row = await disputeRow(id);
    expect([row.status, row.ownerId, row.escalatedAt]).toEqual(["open", null, null]);
    expect(await auditOf(row.id)).toEqual(["dispute.opened"]);
  });

  test("@WF-073 not found and load error with Try Again on the detail", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    await staffPage(page, ["disputes"]);
    await open(page, "/admin/disputes/DSP-999999");
    await expect(page.getByTestId("not-found")).toContainText("We couldn't find this record");
    await expect(page.getByTestId("not-found-exit")).toHaveAttribute("href", "/admin/disputes");
    await checkPage(page);

    const w = await disputeWorld();
    const { orderId } = await disputeOrder(w, "in_transit", { payment: null });
    const id = await openDisputeApi(w.buyer.owner, "buyer", orderId);
    let fail = true;
    let gate: () => void = () => {};
    const held = new Promise<void>((r) => (gate = r));
    await page.route(new RegExp(`/api/v1/admin/disputes/${id}$`), async (route) => {
      if (route.request().method() !== "GET" || !fail) return route.fallback();
      await held;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          error: { code: "INTERNAL_ERROR", message: "boom", requestId: "req_e2e_dsp_detail" },
        }),
      });
    });
    await page.goto(`/admin/disputes/${id}`);
    await ready(page);
    await expect(page.getByTestId("page-loading").first()).toBeVisible();
    gate();
    const err = page.getByTestId("load-error").first();
    await expect(err).toContainText("req_e2e_dsp_detail");
    await checkPage(page);
    fail = false;
    await err.getByRole("button", { name: "Try Again" }).click();
    await loaded(page);
    await expect(page.getByTestId("dispute-detail")).toBeVisible();
  });
});
