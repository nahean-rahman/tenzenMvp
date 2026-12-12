// WF-026 buyer order detail `/buyer/orders/:id` (ORD-06..13, UPL-01/02/05) and the WF-095 confirm-delivery view
// (ORD-08; T4-26). Header with status, items with subtotal / shipping / total from minor units, the 10-step lifecycle,
// one payment tracking row (CTO D1: no instalments, no bank details), shipment summary with a tracking link, the party
// timeline (D8), documents with Download all, the order thread with an attachment, cancel with reason (Draft / Pending),
// confirm delivery with condition and photo (In Transit / Delivered; owner and manager only — a viewer cannot), reorder
// (Completed). Hidden: review (flag off), Request Return / Refund (D-06), Download PO. M5 D1 (T5-19): the M5 entry
// points ship on, so "Report a problem" shows inside the BR-DSP-04 window (In Transit / Delivered, owner and manager)
// and the payment card links to Invoices & Payments (WF-028); before T5-19 this spec asserted both hidden (the
// expected behaviour changed by D1). Orders are driven through the real API on new fictional companies.
import { randomUUID } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { db, isolateClient } from "../auth/helpers";
import { apiSession, signInOn } from "../journeys/m3-helpers";
import { recordFullReceipt } from "../journeys/trade";
import { NEEDS_DB, REMOTE } from "../remote";
import {
  PDF_BYTES,
  SUPPLIER_OWNER,
  expectNoAxeViolations,
  expectNoHorizontalOverflow,
  pngFile,
  signIn,
} from "../supplier/helpers";
import {
  buyerCompany,
  markCompleted,
  placeOrder,
  supplierDocument,
  supplierMessage,
  supplierWithProduct,
  token,
} from "./m4-order-fixtures";

test.beforeEach(async ({ page }) => {
  await isolateClient(page);
});

async function openOrder(page: Page, orderId: string) {
  await page.goto(`/buyer/orders/${orderId}`);
  await expect(page.getByTestId("order-detail")).toBeVisible();
}

const HIDDEN_ACTIONS = [/Raise a Dispute/i, /Request Return/i, /Download PO/i, /Review Supplier/i];

test.describe("@WF-026 buyer order detail", () => {
  test("@WF-026 pending order: header, items and totals, lifecycle, payment row, terms; the owner cancels with a reason (ORD-07)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    const tok = token();
    const b = await buyerCompany(`wf026p-${tok.slice(0, 6)}`);
    const s = await supplierWithProduct(`wf026p-${tok.slice(6, 12)}`);
    const { orderId } = await placeOrder(b, s, "pending", { quantity: 600 });
    await signInOn(page, b.owner.email);

    await openOrder(page, orderId);
    await expect(page).toHaveTitle(`${orderId} · Order | Tenzen.shop`);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(orderId);
    await expect(page.getByTestId("order-status")).toContainText("Pending Supplier Acceptance");
    await expect(page.getByTestId("order-subline")).toContainText(s.companyName);
    await expect(page.getByTestId("order-subline")).toContainText(/Placed \d{1,2} [A-Z][a-z]{2} \d{4}/);
    await expect(page.getByTestId("order-acceptance-deadline")).toContainText(/Auto-cancel/i);
    const items = page.getByTestId("order-items");
    await expect(items).toContainText(s.product.name);
    await expect(items).toContainText("$900.00");
    await expect(page.getByTestId("order-lifecycle").locator('[aria-current="step"]')).toContainText(
      "Pending Supplier Acceptance",
    );
    await expect(page.getByTestId("order-payment")).toContainText("T/T");
    await expect(page.getByTestId("order-payment-status")).toContainText("Starts when the supplier accepts");
    await expect(page.getByTestId("order-payment")).not.toContainText(/bank|instal/i);
    await expect(page.getByTestId("order-terms")).toContainText("FOB");
    await expect(page.getByTestId("order-terms")).toContainText("Hamburg");
    await expect(page.getByTestId("order-supplier")).toContainText(s.publicId);
    for (const name of HIDDEN_ACTIONS) await expect(page.getByRole("button", { name })).toHaveCount(0);
    // T5-19: Pending is outside the BR-DSP-04 window, so no "Report a problem"; Invoices (WF-028) is linked.
    await expect(page.getByTestId("order-report-problem")).toHaveCount(0);
    await expect(page.getByTestId("order-invoices-link")).toHaveAttribute("href", "/buyer/invoices");
    await expect(page.getByTestId("delivery-confirmation")).toHaveCount(0);
    // One orange primary at most in the header region (none here: cancel is outline).
    await expect(page.getByTestId("order-actions").locator('[data-variant="primary"]')).toHaveCount(0);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    const trigger = page.getByTestId("order-cancel");
    await trigger.click();
    const d = page.getByRole("alertdialog", { name: new RegExp(`Cancel order ${orderId}`) });
    await expect(d).toBeVisible();
    const reason = d.getByRole("textbox", { name: /Reason/ });
    await expect(reason).toBeFocused();
    await d.getByRole("button", { name: "Cancel Order" }).click();
    await expect(d.getByText("Add a reason to continue.")).toBeVisible();
    await expectNoAxeViolations(page);
    await reason.fill("We ordered from another supplier (fictional).");
    await d.getByRole("button", { name: "Cancel Order" }).click();
    await expect(d).toBeHidden();
    await expect(page.getByTestId("order-notice")).toContainText(`Order ${orderId} cancelled`);
    await expect(page.getByTestId("order-status")).toContainText("Cancelled");
    await expect(page.getByText("We ordered from another supplier (fictional).").first()).toBeVisible();
    await expect(page.getByTestId("order-cancel")).toHaveCount(0);
    const row = await db.order.findUniqueOrThrow({ where: { publicId: orderId } });
    expect(row.status).toBe("cancelled");
    expect(row.cancelReason).toBe("We ordered from another supplier (fictional).");
    await page.getByRole("tab", { name: "Activity" }).click();
    await expect(page.getByTestId("order-tabs")).toContainText(/Order cancelled/i);
  });

  test("@WF-026 documents with Download all, and the order thread with an attachment (ORD-09..12, BR-ORD-22)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(150_000);
    const tok = token();
    const b = await buyerCompany(`wf026m-${tok.slice(0, 6)}`);
    const s = await supplierWithProduct(`wf026m-${tok.slice(6, 12)}`);
    const { orderId } = await placeOrder(b, s, "accepted");
    await signInOn(page, b.owner.email);
    await openOrder(page, orderId);

    await expect(page.getByTestId("order-payment-status")).toContainText("Awaiting Payment");
    await page.getByRole("tab", { name: /Documents \(0\)/ }).click();
    await expect(page.getByTestId("order-documents")).toContainText("No documents yet");
    await expect(page.getByTestId("order-documents").getByRole("link", { name: /Download all/i })).toHaveCount(0);

    await supplierDocument(s, orderId, "pi", `proforma-${tok.slice(0, 6)}.pdf`);
    await supplierMessage(s, orderId, `Proforma attached for ${tok} (fictional).`);
    await page.reload();
    await page.getByRole("tab", { name: /Documents \(1\)/ }).click();
    const docs = page.getByTestId("order-documents");
    await expect(docs).toContainText("Proforma invoice");
    await expect(docs).toContainText(`proforma-${tok.slice(0, 6)}.pdf`);
    const all = docs.getByRole("link", { name: /Download all/i });
    await expect(all).toBeVisible();
    const zip = await page.request.get((await all.getAttribute("href"))!);
    expect(zip.status()).toBe(200);
    expect(zip.headers()["content-type"]).toContain("application/zip");
    const file = docs.getByRole("link", { name: new RegExp(`proforma-${tok.slice(0, 6)}`) }).first();
    const pdf = await page.request.get((await file.getAttribute("href"))!);
    expect(pdf.status()).toBe(200);

    await page.getByRole("tab", { name: /Messages/ }).click();
    const msgs = page.getByTestId("order-messages");
    await expect(msgs).toContainText(`Proforma attached for ${tok} (fictional).`);
    const composer = page.getByTestId("order-composer");
    await composer.getByRole("button", { name: /Attach Files/ }).click();
    await composer.locator('input[type="file"]').setInputFiles({
      name: "packing-spec.pdf",
      mimeType: "application/pdf",
      buffer: PDF_BYTES,
    });
    await expect(composer.getByText("packing-spec.pdf")).toBeVisible();
    const text = `Please confirm carton marks ${tok} (fictional).`;
    await composer.getByRole("textbox", { name: /Reply to/ }).fill(text);
    await composer.getByRole("button", { name: "Send Reply" }).click();
    await expect(msgs).toContainText(text);
    await expect(msgs.getByRole("link", { name: /packing-spec\.pdf/ })).toBeVisible();
    const sent = await db.message.findFirstOrThrow({ where: { body: text } });
    expect(sent.threadType).toBe("order");
    // The supplier reads it on its side (SORD-11).
    const sup = await apiSession(s.owner.email);
    const thread = await sup.get(`/api/v1/supplier/orders/${orderId}/messages`);
    expect(JSON.stringify(await thread.json())).toContain(text);
    await sup.dispose();
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);
  });

  test("@WF-026 a viewer reads everything but gets no actions; the server refuses its writes", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    const tok = token();
    const b = await buyerCompany(`wf026v-${tok.slice(0, 6)}`);
    const s = await supplierWithProduct(`wf026v-${tok.slice(6, 12)}`);
    const { orderId } = await placeOrder(b, s, "pending");
    await signInOn(page, b.viewer.email);
    await openOrder(page, orderId);
    await expect(page.getByTestId("order-items")).toContainText(s.product.name);
    await expect(page.getByTestId("order-cancel")).toHaveCount(0);
    await page.getByRole("tab", { name: /Messages/ }).click();
    await expect(page.getByTestId("order-composer")).toContainText("Your role can read this conversation but not reply");
    const cancel = await page.request.post(`/api/v1/buyer/orders/${orderId}/cancel`, {
      headers: { origin: new URL(page.url()).origin },
      data: { reason: "Viewer tries to cancel (fictional)." },
    });
    expect(cancel.status()).toBe(403);
    await expectNoAxeViolations(page);
  });

  test("@WF-026 another company's order is not found; a malformed id is 404; supplier-only users are denied; load error recovers", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(120_000);
    const tok = token();
    const b = await buyerCompany(`wf026x-${tok.slice(0, 6)}`);
    const other = await buyerCompany(`wf026y-${tok.slice(0, 6)}`);
    const s = await supplierWithProduct(`wf026x-${tok.slice(6, 12)}`);
    const { orderId } = await placeOrder(b, s, "pending");

    await signInOn(page, other.owner.email);
    await page.goto(`/buyer/orders/${orderId}`);
    await expect(page.getByTestId("order-not-found")).toContainText("Order not found");
    await expect(page.getByTestId("order-detail")).toHaveCount(0);
    await expectNoAxeViolations(page);
    const res = await page.goto("/buyer/orders/not-an-order");
    expect(res?.status()).toBe(404);

    await page.context().clearCookies();
    await signInOn(page, b.owner.email);
    let fail = true;
    await page.route(`**/api/v1/buyer/orders/${orderId}`, (route) =>
      fail
        ? route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ error: { code: "unavailable", message: "down", requestId: "req-wf026-test" } }),
          })
        : route.continue(),
    );
    await page.goto(`/buyer/orders/${orderId}`);
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load this order");
    await expect(err).toContainText("req-wf026-test");
    fail = false;
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByTestId("order-detail")).toBeVisible();

    await page.context().clearCookies();
    await signIn(page, SUPPLIER_OWNER);
    await page.goto(`/buyer/orders/${orderId}`);
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(page.getByTestId("order-detail")).toHaveCount(0);
  });

  test("@WF-026 a Completed order reorders into a new Draft with the same items (ORD-13)", async ({ page }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(150_000);
    const tok = token();
    const b = await buyerCompany(`wf026r-${tok.slice(0, 6)}`);
    const s = await supplierWithProduct(`wf026r-${tok.slice(6, 12)}`);
    const { orderId } = await placeOrder(b, s, "in_transit", { quantity: 800 });
    const buyer = await apiSession(b.owner.email);
    const conf = await buyer.post(`/api/v1/buyer/orders/${orderId}/confirm-delivery`, {
      headers: { "idempotency-key": randomUUID() },
      data: { condition: "good" },
    });
    expect(conf.status(), await conf.text()).toBe(200);
    await buyer.dispose();
    await markCompleted(orderId);

    await signInOn(page, b.manager.email);
    await openOrder(page, orderId);
    await expect(page.getByTestId("order-status")).toContainText("Completed");
    const reorder = page.getByTestId("order-reorder");
    await expect(reorder).toBeVisible();
    await expect(page.getByTestId("order-cancel")).toHaveCount(0);
    await expect(page.getByTestId("order-actions").locator('[data-variant="primary"]')).toHaveCount(1);
    await reorder.click();
    await expect(page).not.toHaveURL(new RegExp(`/buyer/orders/${orderId}$`));
    await expect(page.getByTestId("order-detail")).toBeVisible();
    await expect(page.getByTestId("order-status")).toContainText("Draft");
    await expect(page.getByTestId("order-items")).toContainText(s.product.name);
    await expect(page.getByTestId("order-items")).toContainText("800");
    const newId = new URL(page.url()).pathname.split("/").pop()!;
    const row = await db.order.findUniqueOrThrow({ where: { publicId: newId } });
    const from = await db.order.findUniqueOrThrow({ where: { publicId: orderId } });
    expect(row.status).toBe("draft");
    expect(row.reorderedFromId).toBe(from.id);
    await expectNoHorizontalOverflow(page);
  });
});

test.describe("@WF-095 confirm delivery", () => {
  test("@WF-095 @WF-026 a passed auto-confirm date reads as due, not as a future date; arriving from the list focuses the heading", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(150_000);
    const tok = token();
    const b = await buyerCompany(`wf095d-${tok.slice(0, 6)}`);
    const s = await supplierWithProduct(`wf095d-${tok.slice(6, 12)}`);
    const { orderId } = await placeOrder(b, s, "in_transit");
    // Delivered 8 days ago and CRON-05 has not run yet: the auto-confirm date is yesterday.
    const day = 86_400_000;
    await db.order.update({
      where: { publicId: orderId },
      data: { status: "delivered", deliveredAt: new Date(Date.now() - 8 * day), autoConfirmDueAt: new Date(Date.now() - day) },
    });
    await signInOn(page, b.owner.email);

    // A11Y-02 (T4-43): a client navigation from the list moves focus to the order heading.
    await page.goto("/buyer/orders");
    await page.locator(`a[href="/buyer/orders/${orderId}"]:visible`).first().click();
    await expect(page.getByTestId("order-detail")).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();

    // UX-6 (T4-43): the shared deadline sentence, not "auto-confirms on <past date> if you take no action".
    const auto = page.getByTestId("delivery-auto-confirm");
    await expect(auto).toContainText("Delivery confirms automatically (due");
    await expect(auto).not.toContainText("if you take no action");
    // UX-13: once Delivered the evidence heading is "Proof of delivery".
    await expect(page.locator("#pod-h")).toHaveText("Proof of delivery");
    await expectNoHorizontalOverflow(page);
  });

  test("@WF-095 @WF-026 in transit: proof of delivery panel, a viewer cannot confirm, the owner confirms with condition and photo → payment Pending Clearance (ORD-08)", async ({
    page,
  }) => {
    test.skip(REMOTE, NEEDS_DB);
    test.setTimeout(150_000);
    const tok = token();
    const b = await buyerCompany(`wf095-${tok.slice(0, 6)}`);
    const s = await supplierWithProduct(`wf095-${tok.slice(6, 12)}`);
    const { orderId, shipmentId } = await placeOrder(b, s, "in_transit");

    // Viewer: reads the delivery view, has no Confirm Delivery, and the server refuses (403).
    await signInOn(page, b.viewer.email);
    await openOrder(page, orderId);
    const view = page.getByTestId("delivery-confirmation");
    await expect(view).toBeVisible();
    await expect(view.getByTestId("proof-of-delivery")).toBeVisible();
    // UX-13 (T4-43): before Delivered the documents are shipment documents, not proof of delivery.
    await expect(view.locator("#pod-h")).toHaveText("Shipment documents");
    await expect(page.getByTestId("order-confirm-delivery")).toHaveCount(0);
    // A viewer holds no dispute key (BR-DSP-03): no "Report a problem" (T5-19).
    await expect(page.getByTestId("order-report-problem")).toHaveCount(0);
    await expect(view.getByTestId("delivery-confirm-not-allowed")).toContainText("Owner or a Manager");
    const denied = await page.request.post(`/api/v1/buyer/orders/${orderId}/confirm-delivery`, {
      headers: { origin: new URL(page.url()).origin },
      data: { condition: "good" },
    });
    expect(denied.status()).toBe(403);

    await page.context().clearCookies();
    await signInOn(page, b.owner.email);
    await openOrder(page, orderId);
    await expect(page.getByTestId("order-status")).toContainText("In Transit");
    await expect(page.getByTestId("order-shipment")).toContainText(shipmentId!);
    await expect(page.getByTestId("order-shipment")).toContainText("Maersk");
    await expect(page.getByTestId("order-track")).toHaveAttribute("href", `/buyer/shipments/${shipmentId}`);
    await expect(page.getByTestId("order-payment-status")).toContainText("Awaiting Payment");
    for (const name of HIDDEN_ACTIONS) await expect(page.getByRole("button", { name })).toHaveCount(0);
    // T5-19 (M5 D1): In Transit is inside the BR-DSP-04 window, so the owner may report a problem (WF-105 intake).
    await expect(page.getByTestId("order-report-problem")).toHaveAttribute("href", `/buyer/orders/${orderId}/dispute`);
    await expectNoHorizontalOverflow(page);
    await expectNoAxeViolations(page);

    // B-13 (approved D-31, FF_PAYMENT_INSTALMENTS): Pending Clearance needs the full receipt AND the confirmation, so
    // Finance records the buyer's payment (PAY-03) now; the page shows Payment Received after a reload.
    expect((await recordFullReceipt(orderId)).status).toBe("received");
    await openOrder(page, orderId);
    await expect(page.getByTestId("order-payment-status")).toContainText("Payment Received");

    const trigger = page.getByTestId("order-confirm-delivery");
    await trigger.click();
    const d = page.getByRole("alertdialog", { name: new RegExp(`Confirm delivery of ${orderId}`) });
    await expect(d).toBeVisible();
    await expect(d).toHaveAccessibleDescription(/clearance becomes eligible 3 days/);
    await expect(d.getByRole("radio", { name: "Good" })).toBeFocused();
    await d.getByRole("button", { name: "Confirm Delivery" }).click();
    await expect(d.getByText("Choose the condition the goods arrived in.")).toBeVisible();
    await d.getByRole("radio", { name: "Short" }).click();
    // A11Y-06 (T4-43): Confirm while the photo is still uploading says why, as an alert (as WF-098 does).
    let releaseUpload: () => void = () => {};
    const uploadGate = new Promise<void>((r) => (releaseUpload = r));
    await page.route(/\/api\/v1\/uploads$/, async (route) => {
      await uploadGate;
      await route.continue();
    });
    await d.locator('input[type="file"]').setInputFiles(pngFile("cartons.png"));
    await d.getByRole("button", { name: "Confirm Delivery" }).click();
    await expect(d.getByRole("alert").filter({ hasText: "Wait for the photo to finish uploading." })).toBeVisible();
    await expect(d).toBeVisible();
    releaseUpload();
    await expect(d.getByText("cartons.png uploaded.")).toBeAttached();
    await page.unrouteAll({ behavior: "wait" });
    await expect(d.getByRole("alert").filter({ hasText: "Wait for the photo" })).toHaveCount(0);
    await d.getByRole("textbox", { name: /Note/ }).fill("Two cartons missing (fictional).");
    await expectNoAxeViolations(page);
    await d.getByRole("button", { name: "Confirm Delivery" }).click();
    await expect(d).toBeHidden();

    await expect(page.getByTestId("order-notice")).toContainText("Delivery confirmed");
    await expect(page.getByTestId("order-status")).toContainText("Delivered");
    const confirmed = page.getByTestId("delivery-confirmed");
    await expect(confirmed).toBeVisible();
    await expect(confirmed.getByTestId("delivery-condition")).toHaveText("Short");
    await expect(confirmed).toContainText("Two cartons missing (fictional).");
    await expect(confirmed.getByRole("link", { name: "cartons.png" })).toBeVisible();
    await expect(page.getByTestId("order-payment-status")).toContainText("Pending Clearance");
    await expect(page.getByTestId("order-payment")).toContainText(/Clearance eligible/);
    // UX-14 (T4-43): the timeline names the payment status it moved to.
    await expect(page.getByTestId("order-tabs")).toContainText("Payment status: Pending Clearance");
    await expect(page.getByTestId("order-confirm-delivery")).toHaveCount(0);

    const row = await db.order.findUniqueOrThrow({ where: { publicId: orderId } });
    expect(row.status).toBe("delivered");
    expect(row.deliveryConfirmedAt).not.toBeNull();
    expect(row.deliveryCondition).toBe("short");
    const pay = await db.payment.findFirstOrThrow({ where: { orderId: row.id } });
    expect(pay.status).toBe("pending_clearance");
    await expectNoHorizontalOverflow(page);
  });
});
