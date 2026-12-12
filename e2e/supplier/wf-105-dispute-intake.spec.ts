// WF-105 supplier dispute intake and case view (`/supplier/orders/:id/dispute`, T5-21; spec 06 §12, scope §1 WF-105 and
// §3 DSP-02; DSP-02, DSP-04, DSP-06, DSP-08; BR-DSP-03/04, BR-NOT-12). Covers: the Owner reaches the intake from WF-050
// "Report issue" on a Processing order and opens a dispute with evidence; an `awaiting` payment keeps its status (D3:
// only received / pending clearance payments are held) while the order carries the open-dispute flag; the buyer and
// Disputes staff are notified; Sales and Logistics may not open (blocked form + 403) but reply and add evidence on an
// open case; Finance reads the case only (no composer, 403 on reply); another supplier gets not found / 404; a Completed
// order is outside the BR-DSP-05 window (FF_DISPUTE_WINDOW_EXTENDED, B-11; blocked + 409). Runs at every project width.
import { expect, test, type Page } from "@playwright/test";
import { expectNoAxeViolations, expectNoHorizontalOverflow } from "../design-system/helpers";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import { hydrated } from "../shell/helpers";
import { PDF_BYTES, pngFile } from "./helpers";
import {
  auditOf,
  disputeOrder,
  disputeRow,
  disputeWorld,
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

const intakeUrl = (orderId: string) => `/supplier/orders/${orderId}/dispute`;

async function chooseCategory(page: Page, label: string) {
  await page.getByRole("combobox", { name: "Issue category" }).click();
  await page.getByRole("option", { name: label, exact: true }).click();
}

test.describe("@WF-105 supplier dispute intake", () => {
  test("@WF-105 owner reports an issue on a Processing order with evidence; awaiting payment not held; buyer notified", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const w = await disputeWorld();
    const { orderId, payment } = await disputeOrder(w, "processing", { payment: "awaiting" });
    await signInOn(page, w.supplier.owner.email);
    await page.goto(`/supplier/orders/${orderId}`);
    await hydrated(page);
    const report = page.getByTestId("order-report-issue");
    await expect(report).toHaveAttribute("href", intakeUrl(orderId));
    await report.click();
    await expect(page).toHaveURL(new RegExp(`${intakeUrl(orderId)}$`));
    await expect(
      page
        .getByTestId("dispute-intake")
        .getByRole("heading", { level: 1, name: "Raise a Dispute" }),
    ).toBeVisible();
    await expect(page.getByTestId("dispute-order")).toContainText(w.buyer.name);
    await expect(page.getByTestId("dispute-hold-notice")).toContainText(
      "holds payment clearance for this order",
    );

    await chooseCategory(page, "Documentation issue");
    await page
      .getByTestId("dispute-description")
      .fill("The buyer's LC names the wrong HS code; the bank refuses the documents (fictional).");
    await page
      .getByTestId("dispute-intake-form")
      .locator('input[type="file"]')
      .setInputFiles([
        { name: "lc-copy.pdf", mimeType: "application/pdf", buffer: PDF_BYTES },
        pngFile("bank-notice.png"),
      ]);
    await expect(
      page.getByTestId("evidence-upload-list").locator('li[data-status="done"]'),
    ).toHaveCount(2, { timeout: 20_000 });
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    await page.getByTestId("dispute-submit").click();
    await expect(page).toHaveURL(/\?case=DSP-\d+/);
    const id = new URL(page.url()).searchParams.get("case")!;
    await expect(page.getByTestId("dispute-status")).toContainText("Open");
    await expect(page.getByTestId("dispute-evidence")).toContainText("Evidence (2)");
    await expect(page.getByTestId("dispute-summary")).toContainText("by you");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    const row = await disputeRow(id);
    expect([row.status, row.openedByKind, row.category]).toEqual([
      "open",
      "supplier",
      "documentation_issue",
    ]);
    expect(await auditOf(row.id)).toEqual(["dispute.opened"]);
    expect((await orderRow(orderId)).hasOpenDispute).toBe(true);
    // D3: an awaiting payment keeps its status (the eligibility predicate still blocks it).
    expect((await paymentRow(payment!.id)).status).toBe("awaiting");
    await expect.poll(() => noticeTypes(id, w.buyer.owner.id)).toContain("dispute.opened_buyer");
    expect(await noticeTypes(id, w.disputesStaff.id)).toContain("dispute.opened_staff");
    expect(await noticeTypes(id, w.otherSupplier.owner.id)).toEqual([]);
  });

  test("@WF-105 sales cannot open but replies and adds evidence; finance reads only; another supplier and Completed orders refused", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const w = await disputeWorld();
    const live = await disputeOrder(w, "shipped", { payment: "received" });
    const completed = await disputeOrder(w, "completed", { payment: "cleared" });
    // Shipped is inside the BR-DSP-05 window (FF_DISPUTE_WINDOW_EXTENDED, B-11 approved: both parties, Accepted through
    // Payment Cleared): the Manager opens it (supplier.disputes.open).
    const id = await openDisputeApi(w.supplier.manager, "supplier", live.orderId, {
      category: "payment_issue",
      description: "The 30% deposit was short by $250 (fictional).",
    });

    // Sales: no open key (BR-DSP-03) — the intake explains it, the API refuses.
    await signInOn(page, w.supplier.sales.email);
    await page.goto(intakeUrl(live.orderId));
    await hydrated(page);
    await expect(page.getByTestId("intake-blocked")).toContainText("Your role can't open disputes");
    await expect(page.getByTestId("dispute-intake-form")).toHaveCount(0);
    await expect(page.getByTestId("order-cases")).toContainText(id);
    const salesOpen = await partyPost(
      w.supplier.sales,
      `/api/v1/supplier/orders/${live.orderId}/disputes`,
      {
        category: "payment_issue",
        description: "Sales must not be able to open a dispute (fictional).",
      },
    );
    expect(salesOpen.status).toBe(403);
    // …but responds on the open case (supplier.disputes.respond).
    await page.getByTestId("order-case-link").click();
    await expect(page).toHaveURL(new RegExp(`\\?case=${id}$`));
    await page
      .getByTestId("dispute-composer-body")
      .fill("Our loading photos show 20 full pallets (fictional).");
    await page.getByTestId("dispute-composer-send").click();
    await expect(page.getByTestId("dispute-composer-body")).toHaveValue("");
    await expect(page.getByTestId("dispute-thread").locator("[data-case-thread]")).toContainText(
      "Our loading photos show 20 full pallets",
    );
    await page
      .getByTestId("evidence-form")
      .locator('input[type="file"]')
      .setInputFiles(pngFile("loading-photo.png"));
    await expect(
      page.getByTestId("evidence-form-upload-list").locator('li[data-status="done"]'),
    ).toHaveCount(1, { timeout: 20_000 });
    await page.getByTestId("evidence-form-note").fill("Pallets at the factory gate (fictional).");
    await page.getByTestId("evidence-form-submit").click();
    await expect(page.getByTestId("dispute-evidence")).toContainText("Evidence (1)");
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
    const audits = await auditOf((await disputeRow(id)).id);
    expect(audits).toContain("dispute.message_posted");
    expect(audits).toContain("dispute.evidence_added");

    // Finance: view only (supplier.disputes.view) — the case renders, no composer or evidence form; writes 403.
    await page.context().clearCookies();
    await signInOn(page, w.supplier.finance.email);
    await page.goto(`${intakeUrl(live.orderId)}?case=${id}`);
    await hydrated(page);
    await expect(page.getByTestId("dispute-case")).toBeVisible();
    await expect(page.getByTestId("dispute-thread").locator("[data-case-thread]")).toContainText(
      "Our loading photos show 20 full pallets",
    );
    await expect(page.getByTestId("dispute-composer")).toHaveCount(0);
    await expect(page.getByTestId("evidence-form")).toHaveCount(0);
    expect(
      (
        await partyPost(w.supplier.finance, `/api/v1/supplier/disputes/${id}/messages`, {
          body: "Finance reply (fictional)",
        })
      ).status,
    ).toBe(403);
    await page.goto(intakeUrl(live.orderId));
    await hydrated(page);
    await expect(page.getByTestId("intake-blocked")).toBeVisible();

    // Another supplier: the order and the case are not found.
    await page.context().clearCookies();
    await signInOn(page, w.otherSupplier.owner.email);
    await page.goto(`${intakeUrl(live.orderId)}?case=${id}`);
    await hydrated(page);
    await expect(page.getByTestId("not-found")).toContainText("We couldn't find this dispute");
    expect((await partyGet(w.otherSupplier.owner, `/api/v1/supplier/disputes/${id}`)).status).toBe(
      404,
    );
    const foreign = await partyPost(
      w.otherSupplier.owner,
      `/api/v1/supplier/orders/${live.orderId}/disputes`,
      {
        category: "payment_issue",
        description: "Another supplier's order must stay invisible (fictional).",
      },
    );
    expect(foreign.status).toBe(404);

    // Completed is outside the BR-DSP-05 window: blocked + 409.
    await page.context().clearCookies();
    await signInOn(page, w.supplier.owner.email);
    await page.goto(intakeUrl(completed.orderId));
    await hydrated(page);
    // BR-DSP-17 (B-104, D-31): the supplier window is Accepted … Payment Cleared.
    await expect(page.getByTestId("intake-blocked")).toContainText(
      "Suppliers can raise a dispute from Accepted until Payment Cleared.",
    );
    await expect(page.getByTestId("dispute-intake-form")).toHaveCount(0);
    const late = await partyPost(
      w.supplier.owner,
      `/api/v1/supplier/orders/${completed.orderId}/disputes`,
      {
        category: "payment_issue",
        description: "Completed orders can't be disputed (fictional).",
      },
    );
    expect(late.status).toBe(409);
  });
});
