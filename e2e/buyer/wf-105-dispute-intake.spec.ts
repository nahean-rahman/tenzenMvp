// WF-105 buyer dispute intake and case view (`/buyer/orders/:id/dispute`, T5-21; spec 06 §12, scope §1 WF-105, CTO D7;
// DSP-01, DSP-03, DSP-05, DSP-07; BR-DSP-03/04/06, BR-PAY-04, BR-NOT-12). Covers: the owner reaches the intake from
// WF-026 "Report a problem" at In Transit, the form's validation, a `dispute_evidence` upload (UPL-01 → PUT → UPL-02),
// submit → the case view (`?case=DSP-…`) with status, claim and evidence; the dispute hold on the payment (received →
// on_hold, hold_source dispute) and the order's open-dispute flag; the audit rows; BR-NOT-12 notices (in-app to buyer and
// supplier members holding a dispute key and to Disputes staff; never to a buyer viewer) and the e-mail; a Manager at
// Delivered; one open dispute per order and the BR-DSP-05 window (FF_DISPUTE_WINDOW_EXTENDED, B-11: Accepted offers the
// form, Completed is blocked + 409); the denied paths (viewer → permission-denied + 403, another company → not
// found + 404); spec 10 loading and error with Try Again. Runs at every project width.
import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import { hydrated } from "../shell/helpers";
import { PDF_BYTES } from "../supplier/helpers";
import {
  auditOf,
  db,
  disputeOrder,
  disputeRow,
  disputeWorld,
  emailsTo,
  noticeTypes,
  openDisputeApi,
  orderRow,
  partyGet,
  partyPost,
  paymentRow,
} from "../admin/dispute-fixtures";
import { signInOn } from "../journeys/m3-helpers";

test.beforeEach(() => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
});

const intakeUrl = (orderId: string) => `/buyer/orders/${orderId}/dispute`;
const disputeCount = (orderPublicId: string) =>
  db.dispute.count({ where: { order: { publicId: orderPublicId } } });
const evidenceCount = (disputeId: string) => db.evidence.count({ where: { disputeId } });
const DESCRIPTION =
  "Two cartons (400 jute bags) were missing when the container was unloaded in Hamburg (fictional).";

async function chooseCategory(page: Page, label: string) {
  await page.getByRole("combobox", { name: "Issue category" }).click();
  await page.getByRole("option", { name: label, exact: true }).click();
}

test.describe("@WF-105 buyer dispute intake", () => {
  test("@WF-105 owner reports a problem at In Transit with evidence: case view, payment hold, audit, notices", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const w = await disputeWorld();
    const { orderId, payment } = await disputeOrder(w, "in_transit", { payment: "received" });
    await signInOn(page, w.buyer.owner.email);

    // WF-026 entry point.
    await page.goto(`/buyer/orders/${orderId}`);
    await hydrated(page);
    const report = page.getByTestId("order-report-problem");
    await expect(report).toHaveAttribute("href", intakeUrl(orderId));
    await report.click();
    await expect(page).toHaveURL(new RegExp(`${intakeUrl(orderId)}$`));
    const intake = page.getByTestId("dispute-intake");
    await expect(intake.getByRole("heading", { level: 1, name: "Raise a Dispute" })).toBeVisible();
    await expect(page.getByTestId("dispute-order")).toContainText(orderId);
    await expect(page.getByTestId("dispute-order")).toContainText(w.supplier.name);
    await expect(page.getByTestId("dispute-hold-notice")).toContainText(
      "holds the supplier's payment clearance",
    );
    await expect(page.getByTestId("intake-blocked")).toHaveCount(0);
    // BR-DSP-14 (B-31, approved D-31, ungated): the 48 h first-response target is shown. "Request a Return Instead"
    // stays hidden by ruling (D-06).
    await expect(page.getByTestId("dispute-first-response-target")).toHaveText("Target first response: 48 hours.");
    await expect(page.getByText("Request a Return Instead")).toHaveCount(0);

    // Validation before any request.
    await page.getByTestId("dispute-submit").click();
    await expect(page.getByTestId("dispute-intake-error")).toHaveText(
      "Check the highlighted fields.",
    );
    await expect(page.getByText("Choose what went wrong.")).toBeVisible();
    await expect(page.getByText("Describe the problem in at least 10 characters.")).toBeVisible();
    expect(await disputeCount(orderId)).toBe(0);

    await chooseCategory(page, "Short shipment");
    await page.getByTestId("dispute-description").fill(DESCRIPTION);
    await page.getByTestId("dispute-amount").fill("480.00");
    await page
      .getByTestId("dispute-intake-form")
      .locator('input[type="file"]')
      .setInputFiles({
        name: "unloading-report.pdf",
        mimeType: "application/pdf",
        buffer: PDF_BYTES,
      });
    await expect(
      page.getByTestId("evidence-upload-list").locator('li[data-status="done"]'),
    ).toHaveCount(1, { timeout: 20_000 });
    await page
      .getByTestId("dispute-evidence-note")
      .fill("Unloading report signed by the forwarder (fictional).");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    await page.getByTestId("dispute-submit").click();
    await expect(page).toHaveURL(/\?case=DSP-\d+/);
    const id = new URL(page.url()).searchParams.get("case")!;
    const caseView = page.getByTestId("dispute-case");
    await expect(caseView.getByRole("heading", { level: 1 })).toContainText(id);
    await expect(page.getByTestId("dispute-status")).toContainText("Open");
    await expect(page.getByTestId("dispute-claim")).toContainText("$480.00");
    await expect(caseView.getByTestId("dispute-description")).toContainText(
      "Two cartons (400 jute bags)",
    );
    await expect(page.getByTestId("dispute-evidence")).toContainText("Evidence (1)");
    await expect(page.getByTestId("dispute-stages").locator('[data-stage="open"]')).toHaveAttribute(
      "data-state",
      "current",
    );
    await expect(
      caseView.getByText(
        "Payment clearance for this order is on hold until the dispute is resolved.",
      ),
    ).toBeVisible();
    await expect(page.getByTestId("dispute-composer")).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // Server state: the dispute, the hold (BR-PAY-04, D3) and the open-dispute flag, each audited.
    const row = await disputeRow(id);
    expect(row.status).toBe("open");
    expect(row.openedByKind).toBe("buyer");
    expect(row.category).toBe("short_shipment");
    expect(row.amountClaimedMinor).toBe(48_000n);
    expect(await evidenceCount(row.id)).toBe(1);
    expect((await orderRow(orderId)).hasOpenDispute).toBe(true);
    const held = await paymentRow(payment!.id);
    expect(held.status).toBe("on_hold");
    expect(held.holdSource).toBe("dispute");
    expect(held.onHoldFromStatus).toBe("received");
    expect(await auditOf(row.id)).toEqual(["dispute.opened"]);
    expect(await auditOf(payment!.id)).toContain("payment.on_hold");

    // BR-NOT-12: buyer and supplier members with a dispute key and Disputes staff; never a buyer viewer.
    await expect
      .poll(() => noticeTypes(id, w.supplier.owner.id))
      .toContain("dispute.opened_supplier");
    expect(await noticeTypes(id, w.supplier.sales.id)).toContain("dispute.opened_supplier");
    expect(await noticeTypes(id, w.buyer.manager.id)).toContain("dispute.opened_buyer");
    expect(await noticeTypes(id, w.disputesStaff.id)).toContain("dispute.opened_staff");
    expect(await noticeTypes(id, w.buyer.viewer.id)).toEqual([]);
    expect(await noticeTypes(id, w.otherBuyer.owner.id)).toEqual([]);
    await expect
      .poll(async () => (await emailsTo(w.supplier.owner.email, id)).length)
      .toBeGreaterThan(0);

    // The case survives a reload, and the intake lists it as the order's open case.
    await page.reload();
    await hydrated(page);
    await expect(page.getByTestId("dispute-status")).toContainText("Open");
    await page.goto(intakeUrl(orderId));
    await hydrated(page);
    await expect(page.getByTestId("existing-dispute")).toBeVisible();
    await expect(page.getByTestId("order-cases")).toContainText(id);
    await expect(page.getByTestId("order-case-link")).toHaveAttribute(
      "href",
      `${intakeUrl(orderId)}?case=${id}`,
    );
    // WF-026: the order shows the Disputed flag and links the case (T5-19).
    await page.goto(`/buyer/orders/${orderId}`);
    await hydrated(page);
    await expect(page.getByTestId("order-status")).toContainText("Disputed");
    await expect(page.getByTestId("order-disputes")).toContainText(id);
    await expect(page.getByTestId("order-dispute-link")).toHaveAttribute(
      "href",
      `${intakeUrl(orderId)}?case=${id}`,
    );
  });

  test("@WF-105 manager opens at Delivered; viewer denied; another company not found; outside the window blocked", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const w = await disputeWorld();
    const delivered = await disputeOrder(w, "delivered", { payment: "pending_clearance" });
    const accepted = await disputeOrder(w, "accepted", { payment: "awaiting" });
    const completed = await disputeOrder(w, "completed", { payment: "cleared" });

    // Manager (buyer.disputes.manage) at Delivered: the minimal intake (no amount, no evidence).
    await signInOn(page, w.buyer.manager.email);
    await page.goto(intakeUrl(delivered.orderId));
    await hydrated(page);
    await chooseCategory(page, "Damaged");
    await page
      .getByTestId("dispute-description")
      .fill("Water damage on six cartons at the bottom of the container (fictional).");
    await page.getByTestId("dispute-submit").click();
    await expect(page).toHaveURL(/\?case=DSP-\d+/);
    const id = new URL(page.url()).searchParams.get("case")!;
    await expect(page.getByTestId("dispute-status")).toContainText("Open");
    await expect(page.getByTestId("dispute-evidence")).toContainText("Evidence (0)");
    const held = await paymentRow(delivered.payment!.id);
    expect([held.status, held.holdSource, held.onHoldFromStatus]).toEqual([
      "on_hold",
      "dispute",
      "pending_clearance",
    ]);

    // FF_DISPUTE_WINDOW_EXTENDED (B-11 approved, BR-DSP-05): at most one open dispute per order (409).
    const second = await partyPost(
      w.buyer.manager,
      `/api/v1/buyer/orders/${delivered.orderId}/disputes`,
      {
        category: "damaged",
        description: "A second claim on the same order (fictional).",
      },
    );
    expect([second.status, second.code, second.reason]).toEqual([409, "CONFLICT", "already_exists"]);
    expect(await db.dispute.count({ where: { orderId: (await orderRow(delivered.orderId)).id } })).toBe(1);

    // BR-DSP-05 window, Accepted through Payment Cleared: Accepted now offers the form.
    await page.goto(intakeUrl(accepted.orderId));
    await hydrated(page);
    await expect(page.getByTestId("dispute-intake-form")).toBeVisible();
    await expect(page.getByTestId("intake-blocked")).toHaveCount(0);

    // Outside the window (Completed): the form is not offered and the API refuses (409).
    await page.goto(intakeUrl(completed.orderId));
    await hydrated(page);
    await expect(page.getByTestId("intake-blocked")).toContainText(
      "Buyers can raise a dispute from Accepted until Payment Cleared.",
    );
    await expect(page.getByTestId("dispute-intake-form")).toHaveCount(0);
    const outside = await partyPost(
      w.buyer.manager,
      `/api/v1/buyer/orders/${completed.orderId}/disputes`,
      {
        category: "late_delivery",
        description: "The order is late and nobody answers (fictional).",
      },
    );
    expect(outside.status).toBe(409);
    expect(await auditOf((await orderRow(completed.orderId)).id)).not.toContain("dispute.opened");

    // Viewer (no buyer.disputes.manage): permission-denied page, API 403 on open and on read.
    await page.context().clearCookies();
    await signInOn(page, w.buyer.viewer.email);
    await page.goto(intakeUrl(delivered.orderId));
    await hydrated(page);
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(page.getByTestId("dispute-intake-form")).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    const viewerOpen = await partyPost(
      w.buyer.viewer,
      `/api/v1/buyer/orders/${delivered.orderId}/disputes`,
      {
        category: "damaged",
        description: "A viewer should never be able to open this (fictional).",
      },
    );
    expect(viewerOpen.status).toBe(403);
    expect((await partyGet(w.buyer.viewer, `/api/v1/buyer/disputes/${id}`)).status).toBe(403);
    // Viewers still see the Disputed flag on the order (scope §3 DSP-03), without case links.
    await page.goto(`/buyer/orders/${delivered.orderId}`);
    await hydrated(page);
    await expect(page.getByTestId("order-status")).toContainText("Disputed");
    await expect(page.getByTestId("order-disputes")).toHaveCount(0);
    await expect(page.getByTestId("order-report-problem")).toHaveCount(0);

    // Another buyer company: the order and the case are not found (404, never 403).
    await page.context().clearCookies();
    await signInOn(page, w.otherBuyer.owner.email);
    await page.goto(intakeUrl(delivered.orderId));
    await hydrated(page);
    await expect(page.getByTestId("not-found")).toContainText("We couldn't find this order");
    await page.goto(`${intakeUrl(delivered.orderId)}?case=${id}`);
    await hydrated(page);
    await expect(page.getByTestId("not-found")).toContainText("We couldn't find this dispute");
    await expectNoHorizontalOverflow(page);
    expect((await partyGet(w.otherBuyer.owner, `/api/v1/buyer/disputes/${id}`)).status).toBe(404);
    const foreign = await partyPost(
      w.otherBuyer.owner,
      `/api/v1/buyer/orders/${delivered.orderId}/disputes`,
      {
        category: "damaged",
        description: "Another company's order must stay invisible (fictional).",
      },
    );
    expect(foreign.status).toBe(404);
    const foreignMsg = await partyPost(
      w.otherBuyer.owner,
      `/api/v1/buyer/disputes/${id}/messages`,
      { body: "Hello (fictional)" },
    );
    expect(foreignMsg.status).toBe(404);
    expect((await disputeRow(id)).status).toBe("open");
  });

  test("@WF-105 the owner replies on an open case and sees the 3-way thread; a supplier case is visible to the buyer", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const w = await disputeWorld();
    const { orderId } = await disputeOrder(w, "delivered", { payment: "pending_clearance" });
    // Opened by the supplier: the buyer sees "by the supplier" and can still reply (DSP-05).
    const id = await openDisputeApi(w.supplier.owner, "supplier", orderId, {
      category: "payment_issue",
      description: "The 70% balance has not arrived 10 days after delivery (fictional).",
    });
    await signInOn(page, w.buyer.owner.email);
    await page.goto(`${intakeUrl(orderId)}?case=${id}`);
    await hydrated(page);
    await expect(page.getByTestId("dispute-summary")).toContainText("by the supplier");
    await expect(page.getByTestId("dispute-thread").locator("[data-case-thread]")).toContainText(
      "No messages yet",
    );
    await page.getByTestId("dispute-composer-send").click();
    await expect(page.getByText("Write a message first.")).toBeVisible();
    await page
      .getByTestId("dispute-composer-body")
      .fill("The balance was sent on 20 Nov, reference attached later (fictional).");
    await page.getByTestId("dispute-composer-send").click();
    await expect(page.getByTestId("dispute-composer-body")).toHaveValue("");
    await expect(page.getByTestId("dispute-thread").locator("[data-case-thread]")).toContainText(
      "The balance was sent on 20 Nov",
    );
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    expect(await auditOf((await disputeRow(id)).id)).toEqual([
      "dispute.opened",
      "dispute.message_posted",
    ]);
    await expect
      .poll(() => noticeTypes(id, w.supplier.owner.id))
      .toContain("dispute.updated_supplier");
  });

  test("@WF-105 loading, then a load error with Try Again that recovers", async ({ page }) => {
    const w = await disputeWorld();
    const { orderId } = await disputeOrder(w, "in_transit", { payment: null });
    await signInOn(page, w.buyer.owner.email);
    let fail = true;
    let gate: () => void = () => {};
    const held = new Promise<void>((r) => (gate = r));
    await page.route(new RegExp(`/api/v1/buyer/orders/${orderId}$`), async (route) => {
      if (route.request().method() !== "GET" || !fail) return route.fallback();
      await held;
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({
          error: { code: "INTERNAL_ERROR", message: "boom", requestId: "req_e2e_dsp_intake" },
        }),
      });
    });
    await page.goto(intakeUrl(orderId));
    await hydrated(page);
    await expect(page.getByRole("status").filter({ hasText: "Loading the order" })).toBeVisible();
    gate();
    const err = page.getByTestId("load-error");
    await expect(err).toBeVisible();
    await expect(err).toContainText("req_e2e_dsp_intake");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    fail = false;
    await err.getByRole("button", { name: "Try Again" }).click();
    await expect(page.getByTestId("dispute-intake-form")).toBeVisible();
    await expect(page.getByTestId("load-error")).toHaveCount(0);
  });
});
