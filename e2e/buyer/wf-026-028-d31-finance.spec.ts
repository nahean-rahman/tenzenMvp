// D-31 buyer finance (B-13 BR-PAY-08 FF_PAYMENT_INSTALMENTS; B-19 BR-FIN-09 FF_PAYMENT_RECEIPTS; FF_INVOICE_PDF stays
// off). WF-026: an order split into instalment rows shows one line per row (label, amount, status, received date).
// WF-028: the buyer Owner uploads a payment receipt (`payment_receipt` upload, INV-10) and sees it listed with
// "Download Receipt" (UPL-05). WF-023: the confirmation offers "Upload Payment Receipt" before a receipt exists and
// "Download Receipt" after. The flags are switched in `feature_flags` for this file (serial) and restored afterwards;
// the server reads them through a 10-second cache, so each page is reloaded until the flagged element shows.
import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type { FlagKey } from "@tenzen/shared";
import { NEEDS_STAFF_FIXTURE, REMOTE } from "../remote";
import { PDF_BYTES, checkPage, db, finOrder, finWorld, open, userPage, type FinWorld } from "../admin/finance-fixtures";

test.describe.configure({ mode: "serial" });

const FLAGS: FlagKey[] = ["FF_PAYMENT_INSTALMENTS", "FF_PAYMENT_RECEIPTS"];
let saved: { key: string; enabled: boolean }[] = [];

test.beforeAll(async () => {
  if (REMOTE) return;
  saved = await db.featureFlag.findMany({ where: { key: { in: FLAGS } }, select: { key: true, enabled: true } });
  for (const key of FLAGS)
    await db.featureFlag.upsert({ where: { key }, create: { id: randomUUID(), key, enabled: true }, update: { enabled: true } });
});

test.afterAll(async () => {
  if (REMOTE) return;
  for (const key of FLAGS) {
    const before = saved.find((s) => s.key === key);
    if (before) await db.featureFlag.update({ where: { key }, data: { enabled: before.enabled } });
    else await db.featureFlag.deleteMany({ where: { key } });
  }
});

test.beforeEach(() => {
  test.skip(REMOTE, NEEDS_STAFF_FIXTURE);
});

/** Reloads `path` until `testId` is visible (the server's flag cache lives 10 s). */
async function openFlagged(page: Page, path: string, testId: string) {
  await expect(async () => {
    await open(page, path);
    await expect(page.getByTestId(testId).first()).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000, intervals: [1_000, 2_000, 3_000] });
}

/** An accepted order split 30 / 70: the advance received, the balance awaiting. */
async function splitOrder(w: FinWorld) {
  const order = await finOrder(w, "processing", { totalMinor: 1_560_000n });
  const advance = await db.payment.create({
    data: {
      id: randomUUID(),
      orderId: order.id,
      amountMinor: 468_000n,
      receivedAmountMinor: 468_000n,
      currency: "USD",
      status: "received",
      createdReason: "order_accepted",
      label: "Advance (30%)",
      receivedAt: new Date("2026-11-05T10:00:00Z"),
      receivedReference: "SWIFT HH-118",
      createdAt: new Date(Date.now() - 10_000),
    },
  });
  const balance = await db.payment.create({
    data: {
      id: randomUUID(),
      orderId: order.id,
      amountMinor: 1_092_000n,
      currency: "USD",
      status: "awaiting",
      createdReason: "instalment",
      label: "Balance (70%)",
    },
  });
  return { order, advance, balance };
}

test.describe("@WF-026 @WF-028 @WF-023 D-31 buyer finance: instalments and payment receipts", () => {
  test("@WF-026 instalment rows on the order's payment card", async ({ page }) => {
    const w = await finWorld();
    const { order } = await splitOrder(w);
    await userPage(page, w.buyer.members.owner.email);
    await openFlagged(page, `/buyer/orders/${order.publicId}`, "order-payment");
    const rows = page.getByTestId("order-instalment");
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0)).toContainText("Advance (30%)");
    await expect(rows.nth(0)).toContainText("$4,680.00");
    await expect(rows.nth(0)).toContainText("Received");
    await expect(rows.nth(1)).toContainText("Balance (70%)");
    await expect(rows.nth(1)).toContainText("$10,920.00");
    await checkPage(page, "order detail instalments");
  });

  test("@WF-028 @WF-023 upload a payment receipt, list it with Download Receipt, and download it from the confirmation", async ({ page }) => {
    test.setTimeout(180_000);
    const w = await finWorld();
    const { order } = await splitOrder(w);
    await userPage(page, w.buyer.members.owner.email);

    // WF-023 before any receipt: Upload Payment Receipt → WF-028 with the order filled in.
    await openFlagged(page, `/buyer/orders/${order.publicId}/confirmation`, "confirmation-upload-receipt");
    await expect(page.getByTestId("confirmation-download-receipt")).toHaveCount(0);
    await page.getByTestId("confirmation-upload-receipt").click();
    await expect(page).toHaveURL(new RegExp(`/buyer/invoices\\?orderId=${order.publicId}`));
    await openFlagged(page, `/buyer/invoices?orderId=${order.publicId}`, "upload-receipt");
    await expect(page.getByText("Bank SWIFT copy or L/C advice — Finance reconciles it against the invoice")).toBeVisible();
    await expect(page.getByTestId("upload-receipt-order")).toHaveValue(order.publicId);

    // Submitting empty shows the field errors.
    await page.getByTestId("upload-receipt-submit").click();
    await expect(page.getByText("Enter the receipt or bank reference number.")).toBeVisible();

    const number = `SWIFT-${w.tok.slice(0, 6).toUpperCase()}`;
    await page.getByTestId("upload-receipt-find").click();
    await expect(page.getByText(`Order found: ${order.publicId}`)).toBeVisible();
    await page.getByTestId("upload-receipt-number").fill(number);
    await page.getByTestId("upload-receipt-amount").fill("4680.00");
    await page
      .getByTestId("upload-receipt")
      .locator('input[type="file"]')
      .setInputFiles({ name: "swift-copy.pdf", mimeType: "application/pdf", buffer: PDF_BYTES });
    await expect(page.getByTestId("upload-receipt-files")).toContainText("swift-copy.pdf");
    await expect(page.getByTestId("upload-receipt-files").getByText("Uploaded", { exact: true })).toBeVisible({ timeout: 30_000 });
    await page.getByTestId("upload-receipt-submit").click();
    await expect(page.getByText("Receipt uploaded")).toBeVisible();

    const listed = page.getByTestId("buyer-receipt").filter({ hasText: number });
    await expect(listed).toContainText("$4,680.00");
    const download = listed.getByTestId("receipt-download");
    await expect(download).toBeVisible();
    const href = await download.getAttribute("href");
    expect(href).toMatch(/^\/api\/v1\/uploads\/[0-9a-f-]+\/content$/);
    expect((await page.request.get(href!, { maxRedirects: 0 })).status()).toBe(302);
    await checkPage(page, "buyer invoices receipts");

    // WF-023 now offers the uploaded receipt.
    await openFlagged(page, `/buyer/orders/${order.publicId}/confirmation`, "confirmation-download-receipt");
    await expect(page.getByTestId("confirmation-download-receipt")).toHaveAttribute("href", href!);
    await expect(page.getByTestId("confirmation-upload-receipt")).toHaveCount(0);
  });
});
