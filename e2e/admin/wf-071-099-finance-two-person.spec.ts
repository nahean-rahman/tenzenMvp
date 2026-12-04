// WF-071 / WF-102 two-person approval of settlements over $50,000 (T5-20; BR-FIN-04, BR-FIN-05 / B-15, ADR-011 item 5;
// STL-02, STL-04; CLAUDE.md "Settlements over $50,000 need a second Finance approval"). A settlement whose net USD is
// $50,000.01 is created through the UI and needs two approvals from DIFFERENT Finance users: the first approval keeps
// it Scheduled; the same user approving again is refused (UI message from the server's 409 and the API's 409
// `second_approver_required`, nothing changes); a second Finance user's approval moves it to Processing with both
// approvers recorded and audit-logged. The boundary: exactly $50,000.00 needs one approval (strictly greater than).
// Every fixture is new and fictional (finance-fixtures.ts).
import { expect, test, type Page } from "@playwright/test";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import {
  api,
  auditActions,
  checkPage,
  cleared,
  db,
  finWorld,
  loaded,
  newPage,
  open,
  shown,
  staffPage,
} from "./finance-fixtures";

test.beforeEach(() => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
});

const settlementOf = (supplierId: string) =>
  db.settlement.findFirstOrThrow({ where: { supplierId } });

async function settlementsSearch(page: Page, q: string) {
  await page.getByTestId("settlement-search").fill(q);
  await page.getByTestId("settlement-search-submit").click();
  await loaded(page);
}

test.describe("@WF-071 @WF-102 settlements over $50,000 need two different Finance approvers", () => {
  test("@WF-071 @WF-102 $50,000.01: first approval keeps it Scheduled, the same user again is refused (409), a second Finance user approves", async ({
    page,
    browser,
  }) => {
    test.setTimeout(300_000);
    const w = await finWorld();
    const c = await cleared(w, { amount: 5_000_001n });
    const fin1 = await staffPage(page, ["finance"], "fin1");

    // Create through WF-071 (the group of this supplier).
    await open(page, "/admin/finance?tab=operations");
    await page.getByTestId("create-settlement").click();
    const create = page.getByTestId("create-settlement-dialog");
    await expect(create.getByTestId("candidates-loading")).toHaveCount(0);
    const group = create.getByTestId("settlement-group");
    if ((await group.count()) > 0)
      await group.getByRole("radio", { name: new RegExp(`${w.tok}.*USD`) }).click();
    await expect(create.getByTestId(`settlement-payment-${c.order.publicId}`)).toBeVisible();
    await expect(create.getByTestId("settlement-gross")).toContainText("$50,000.01");
    await expect(create).toContainText("two different Finance users must approve it");
    await page.getByTestId("create-settlement-dialog-confirm").click();
    await expect(
      page
        .getByText("It is over $50,000, so two Finance approvals are needed.", { exact: true })
        .first(),
    ).toBeVisible();
    const s = await settlementOf(w.supplier.id);
    expect(s.requiresSecondApproval).toBe(true);
    expect(s.netUsdMinor).toBe(5_000_001n);
    expect(s.status).toBe("scheduled");

    // Detail: the banner asks for two approvals; a second tab of the same user stays on the old page.
    const detail = `/admin/finance/settlements/${s.publicId}`;
    await open(page, detail);
    await expect(page).toHaveTitle(new RegExp(s.publicId));
    await expect(page.getByText("Two Finance approvals needed")).toBeVisible();
    await expect(page.getByText(`${s.publicId} is over $50,000`)).toBeVisible();
    await expect(page.getByText("0 of 2 approvals", { exact: true }).first()).toBeVisible();
    const stale = await page.context().newPage();
    await open(stale, detail);
    await expect(stale.getByTestId("settlement-approve")).toHaveText("Approve");

    // First approval (fin1).
    await page.getByTestId("settlement-approve").click();
    const dlg = page.getByRole("dialog", { name: `Approve ${s.publicId}?` });
    await expect(dlg).toContainText(
      "This settlement is over $50,000, so a second Finance user must also approve it before it moves to Processing.",
    );
    await expect(page.getByTestId("settlement-dialog-net")).toHaveText("$50,000.01");
    await checkPage(page, "approve dialog");
    await page.getByTestId("approve-dialog-confirm").click();
    await expect(page.getByText("First approval recorded", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Waiting for a second Finance approver")).toBeVisible();
    await expect(page.getByText("You approved first")).toBeVisible();
    await expect(page.getByText("1 of 2 approvals", { exact: true }).first()).toBeVisible();
    // The server no longer offers Approve to the first approver.
    await expect(page.getByTestId("settlement-approve")).toHaveCount(0);
    await checkPage(page, "after first approval");
    let row = await db.settlement.findUniqueOrThrow({ where: { id: s.id } });
    expect(row.status).toBe("scheduled");
    expect(row.firstApprovedById).toBe(fin1.id);
    expect(row.secondApprovedById).toBeNull();

    // Same user twice, from the stale tab: refused by the server, shown in the dialog, nothing changes.
    await stale.getByTestId("settlement-approve").click();
    await stale.getByTestId("approve-dialog-confirm").click();
    await expect(stale.getByTestId("approve-dialog-error")).toHaveText(
      "You already approved this settlement. Another Finance user must give the second approval.",
    );
    await expect(stale.getByRole("dialog")).toBeVisible();
    await stale.close();
    // ...and on the API: 409 second_approver_required.
    const twice = await api(
      page,
      "POST",
      `/api/v1/admin/finance/settlements/${s.publicId}/approve`,
      {},
    );
    expect(twice.status).toBe(409);
    expect(twice.reason).toBe("second_approver_required");
    row = await db.settlement.findUniqueOrThrow({ where: { id: s.id } });
    expect(row.status).toBe("scheduled");
    expect(row.secondApprovedById).toBeNull();
    const firstAudit = await auditActions({ entityPublicId: s.publicId });
    expect(firstAudit.filter((a) => a === "settlement.first_approved")).toHaveLength(1);

    // A different Finance user: the list marks it as awaiting a second approval; Second Approval → Processing.
    const p2 = await newPage(browser);
    const fin2 = await staffPage(p2, ["finance"], "fin2");
    await open(p2, "/admin/finance/settlements?awaiting=1");
    await settlementsSearch(p2, s.publicId);
    await expect(shown(p2.getByTestId(`approve-${s.publicId}`))).toHaveText("Second Approval");
    await expect(
      p2.locator('[data-approval="needs_second"]').filter({ visible: true }).first(),
    ).toContainText("2nd approval needed");
    await checkPage(p2, "settlements list awaiting");
    await shown(p2.getByTestId(`approve-${s.publicId}`)).click();
    const dlg2 = p2.getByRole("dialog", { name: `Give the second approval for ${s.publicId}?` });
    await expect(dlg2).toContainText("Second approval needed");
    await p2.getByTestId("approve-dialog-confirm").click();
    await expect(p2.getByText(`${s.publicId} approved`, { exact: true }).first()).toBeVisible();
    row = await db.settlement.findUniqueOrThrow({ where: { id: s.id } });
    expect(row.status).toBe("processing");
    expect(row.firstApprovedById).toBe(fin1.id);
    expect(row.secondApprovedById).toBe(fin2.id);
    expect(row.secondApprovedAt).not.toBeNull();
    const all = await auditActions({ entityPublicId: s.publicId });
    expect(all.filter((a) => a === "settlement.first_approved")).toHaveLength(1);
    expect(
      all.filter((a) => /processing|approved$/.test(a) && a !== "settlement.first_approved").length,
      all.join(),
    ).toBe(1);
    // Both approvers are named on the record.
    await open(p2, detail);
    await expect(p2.getByText("Both approvals recorded")).toBeVisible();
    await expect(p2.getByText("2 of 2 approvals", { exact: true }).first()).toBeVisible();
    await expect(p2.getByTestId("settlement-mark-paid")).toBeVisible();
    // A third approval is refused: it is no longer Scheduled.
    expect(
      (await api(page, "POST", `/api/v1/admin/finance/settlements/${s.publicId}/approve`, {}))
        .status,
    ).toBe(409);
    await p2.context().close();
  });

  test("@WF-071 @WF-102 exactly $50,000.00 needs one approval (strictly greater than the threshold)", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const w = await finWorld();
    const c = await cleared(w, { amount: 5_000_000n });
    await staffPage(page, ["finance"], "fin-50k");
    const created = await api(page, "POST", "/api/v1/admin/finance/settlements", {
      supplierId: w.supplier.publicId,
      paymentIds: [c.payment.id],
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const s = await settlementOf(w.supplier.id);
    expect(s.requiresSecondApproval).toBe(false);
    await open(page, `/admin/finance/settlements/${s.publicId}`);
    await expect(page.getByText("Two Finance approvals needed")).toHaveCount(0);
    await expect(page.getByTestId("settlement-net")).toContainText("$50,000.00");
    await page.getByTestId("settlement-approve").click();
    await expect(page.getByRole("dialog")).toContainText(
      "The settlement moves to Processing. Then transfer the payout at the bank and mark it paid.",
    );
    await page.getByTestId("approve-dialog-confirm").click();
    await expect(page.getByText(`${s.publicId} approved`, { exact: true }).first()).toBeVisible();
    expect((await db.settlement.findUniqueOrThrow({ where: { id: s.id } })).status).toBe(
      "processing",
    );
    await expect(page.getByTestId("settlement-mark-paid")).toBeVisible();
    await checkPage(page, "single approval");
  });
});
