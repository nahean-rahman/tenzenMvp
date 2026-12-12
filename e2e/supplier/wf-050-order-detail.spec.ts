// WF-050 supplier order detail (`/supplier/orders/:id`, served by the ORD-… public id; SORD-02…12, SSHP-02; spec
// 05 §10; T4-29 with the T4-F6 frontend part). Covers, end to end against the real API and database: the buyer company
// and contact from order creation (D5), items and totals, terms, the auto-cancel countdown (BR-ORD-05); Request
// changes (SORD-05, an order message while FF_ORDER_CHANGE_REQUESTS is off), Accept (SORD-03, D1 payment record),
// a message to the buyer (SORD-12), Start processing (SORD-06), a progress note (SORD-07), a PI document (UPL-01/02 +
// SORD-08), Mark ready (SORD-09) and Create shipment (SSHP-02: method, carrier, pickup date → WF-052); Reject with a
// reason (SORD-04); a late accept answering 409 with the effective cancellation (D12) and an overdue order shown as
// cancelled; Remind buyer (SORD-10); roles: Logistics cannot accept, Sales marks ready, Finance sees the payment
// amount and the Viewer sees it masked, the Viewer has no actions; another company's order is not found, a buyer-only
// user is denied; the loading, error (Try Again) and not-found states; axe and no horizontal overflow at every width.
import { expect, test, type Page } from "@playwright/test";
import { isolateClient } from "../auth/helpers";
import { NEEDS_DB, REMOTE } from "../remote";
import { flagsOn } from "../admin/d31-flags";
import {
  BUYER_OWNER,
  chooseFileAndAwaitUpload,
  originHeader,
  pdfFile,
  pickOption,
  signIn,
  signInFresh,
} from "./helpers";
import {
  apiSession,
  checkPage,
  db,
  makeOrder,
  orderRow,
  orderWorld,
  switchTo,
  token,
} from "./orders-fixtures";

test.beforeEach(async ({ page }) => {
  test.skip(REMOTE, NEEDS_DB);
  await isolateClient(page);
});

const DAY = 86_400_000;
const HOUR = 3_600_000;
const path = (id: string) => `/supplier/orders/${id}`;
const status = (page: Page) => page.getByTestId("order-status");
const notice = (page: Page) => page.getByTestId("order-notice");
const actions = (page: Page) => page.getByTestId("order-actions-panel");

test.describe("@WF-050 supplier order detail (T4-29)", () => {
  test("@WF-050 owner: D5 buyer contact, request changes, accept, message, process, note, PI, ready, create shipment", async ({
    page,
  }) => {
    test.setTimeout(180_000);
    const w = await orderWorld(token());
    const o = await makeOrder(w, "pending_supplier_acceptance", {
      deadline: new Date(Date.now() + 4 * DAY - HOUR),
    });
    await signInFresh(page, w.supplier.owner.email);
    await page.goto(path(o.publicId));

    const h1 = page.getByRole("heading", { level: 1 });
    await expect(h1).toHaveText(o.publicId);
    await expect(page).toHaveTitle(new RegExp(`^${o.publicId} · `));
    await expect(page.getByTestId("order-subline")).toContainText(w.buyer.companyName);
    await expect(page.getByTestId("order-subline")).toContainText("$2,500.00");
    await expect(status(page)).toContainText("Pending Supplier Acceptance");
    await expect(page.getByTestId("order-deadline")).toContainText("Auto-cancel in 4 days");
    await expect(actions(page)).toContainText("Accept or reject by");
    // D5 / T4-F6: the buyer company and the contact who placed the order.
    const buyerCard = page.getByTestId("order-buyer");
    await expect(page.getByTestId("order-buyer-company")).toContainText(w.buyer.companyName);
    await expect(page.getByTestId("order-buyer-contact")).toContainText(w.buyer.name);
    await expect(page.getByTestId("order-buyer-contact")).toContainText(w.buyer.email);
    await expect(buyerCard).toContainText("Germany");
    // Items, terms, payment not started yet; lifecycle names the current step.
    await expect(page.getByTestId("order-items")).toContainText(`Jute shopping bags ${w.tok}`);
    await expect(page.getByTestId("order-items")).toContainText("$2,400.00");
    await expect(page.getByTestId("order-terms")).toContainText("FOB");
    await expect(page.getByTestId("order-terms")).toContainText("30/70 T/T");
    await expect(page.getByTestId("order-payment-none")).toBeVisible();
    await expect(
      page.getByTestId("order-lifecycle").locator('[aria-current="step"]'),
    ).toContainText("Pending Supplier Acceptance");
    await expect(page.getByTestId("order-detail")).not.toContainText(/AWB/);
    await checkPage(page);

    // Request changes (SORD-05): validation first, then the message lands in the thread.
    await page.getByTestId("order-request-changes").click();
    const changes = page.getByRole("dialog", { name: `Request changes to ${o.publicId}` });
    await expect(changes.getByTestId("request-changes-text")).toBeFocused();
    await changes.getByTestId("request-changes-submit").click();
    await expect(changes.getByText("Describe the change you need")).toBeVisible();
    await changes
      .getByTestId("request-changes-text")
      .fill(`Please confirm the print colour ${w.tok} (fictional).`);
    await checkPage(page);
    await changes.getByTestId("request-changes-submit").click();
    await expect(changes).toBeHidden();
    await expect(notice(page)).toContainText("Change request sent");
    await expect(page.getByTestId("order-messages")).toContainText(
      `Change request: Please confirm the print colour ${w.tok}`,
    );

    // UX-9 (T4-43): while Accept Order is the orange step action, the composer's Send Reply is secondary.
    await expect(page.getByRole("button", { name: "Send Reply" })).toHaveAttribute("data-variant", "secondary");
    await expect(actions(page).getByTestId("order-accept")).toHaveAttribute("data-variant", "primary");

    // Accept (SORD-03): payment tracking starts as Awaiting Payment (D1); the owner holds finance access.
    await actions(page).getByTestId("order-accept").click();
    const accept = page.getByRole("alertdialog", {
      name: new RegExp(`Accept order ${o.publicId}`),
    });
    await expect(accept).toContainText(w.buyer.companyName);
    await checkPage(page);
    await accept.getByRole("button", { name: "Accept Order" }).click();
    await expect(accept).toBeHidden();
    await expect(notice(page)).toContainText(`Order ${o.publicId} accepted`);
    await expect(status(page)).toContainText("Accepted");
    await expect(page.getByTestId("order-payment")).toContainText("Awaiting Payment");
    await expect(page.getByTestId("order-payment-amount")).toContainText("$2,500.00");
    await expect
      .poll(async () => (await orderRow(o.publicId)).payments.map((p) => p.status))
      .toEqual(["awaiting"]);

    // Message Buyer jumps to the thread; a message is sent (SORD-12).
    await page.getByTestId("order-message-buyer").click();
    const composer = page.getByTestId("order-composer");
    await composer.getByRole("textbox").fill(`Production starts Monday ${w.tok} (fictional).`);
    await composer.getByRole("button", { name: /Send/ }).click();
    await expect(page.getByTestId("order-messages")).toContainText(
      `Production starts Monday ${w.tok}`,
    );

    // Start processing (SORD-06) → Processing; then a progress note (SORD-07) in the activity.
    await actions(page).getByTestId("order-start-processing").click();
    await expect(status(page)).toContainText("Processing");
    await page.getByTestId("order-progress-note-submit").click();
    await expect(page.getByTestId("order-progress-note")).toContainText(
      "Write the progress note first.",
    );
    await page
      .getByTestId("order-progress-note-text")
      .fill(`Cutting done, printing next ${w.tok}.`);
    await page.getByTestId("order-progress-note-submit").click();
    await expect(notice(page)).toContainText("Progress note added");
    await expect(page.getByTestId("order-activity")).toContainText(
      `Cutting done, printing next ${w.tok}.`,
    );

    // A proforma invoice (UPL-01/02 `order_document` + SORD-08).
    const form = page.getByTestId("order-documents").getByRole("form", { name: "Add a document" });
    await form.getByRole("combobox", { name: "Document type" }).click();
    await page.getByRole("option", { name: "Proforma invoice", exact: true }).click();
    await chooseFileAndAwaitUpload(page, form.locator('input[type="file"]'), pdfFile(`pi-${w.tok}.pdf`));
    await expect(form.getByText(`pi-${w.tok}.pdf uploaded.`)).toBeAttached();
    await form.getByRole("button", { name: "Add Document" }).click();
    await expect(page.getByRole("list", { name: "Order documents" })).toContainText(
      "Proforma invoice",
    );
    await expect(page.getByTestId("order-document-count")).toContainText(
      "1 document on this order",
    );
    // SORD-02 lists the documents (T4-35b): after a reload the PI is still listed, with its download link (UPL-05).
    await page.reload();
    const docList = page.getByRole("list", { name: "Order documents" });
    await expect(docList).toContainText("Proforma invoice");
    const download = docList.getByRole("link", {
      name: new RegExp(`^Download .*pi-${w.tok}\\.pdf$`),
    });
    await expect(download).toHaveAttribute("href", /^\/api\/v1\/uploads\/[0-9a-f-]+\/content$/);
    const file = await page.request.get((await download.getAttribute("href"))!);
    expect(file.status()).toBe(200);
    expect((await file.body()).subarray(0, 5).toString()).toBe("%PDF-");
    await checkPage(page);

    // Mark ready (SORD-09) → Create shipment (SSHP-02): validation, then the shipment page (WF-052).
    await actions(page).getByTestId("order-mark-ready").click();
    await expect(status(page)).toContainText("Ready for Shipment");
    await actions(page).getByTestId("order-create-shipment").click();
    const ship = page.getByRole("dialog", { name: `Create shipment for ${o.publicId}` });
    await ship.getByTestId("shipment-create-submit").click();
    await expect(ship.getByText("Choose how the goods travel.")).toBeVisible();
    await expect(ship.getByText("Enter the pickup date.")).toBeVisible();
    await checkPage(page);
    await pickOption(page, "Shipping method", "Sea freight (FCL)");
    await ship
      .getByTestId("shipment-carrier-text")
      .fill(`Karnaphuli Forwarders ${w.tok.slice(0, 4)} (fictional)`);
    const pickup = new Date(Date.now() + 2 * DAY).toISOString().slice(0, 10);
    await ship.getByTestId("shipment-pickup").fill(pickup);
    await ship.getByTestId("shipment-create-submit").click();
    await page.waitForURL(/\/supplier\/shipments\/SHP-/);
    const row = await orderRow(o.publicId);
    expect(row.status).toBe("ready_for_shipment");
    expect(row.shipments).toHaveLength(1);
    expect(row.shipments[0]!.method).toBe("sea_fcl");
    expect(page.url()).toContain(`/supplier/shipments/${row.shipments[0]!.publicId}`);

    // Back on the order: the shipment is linked; no second Create shipment while FF_MULTI_SHIPMENT is off, Add Another
    // Shipment with it on (BR-SHP-12, D-31).
    await page.goto(path(o.publicId));
    await expect(page.getByTestId("order-shipment-link")).toContainText(row.shipments[0]!.publicId);
    // A11Y-05 (T4-43): the standalone shipment link is a 44 px target below md.
    if (page.viewportSize()!.width < 768)
      expect((await page.getByTestId("order-shipment-link").boundingBox())!.height).toBeGreaterThanOrEqual(44);
    if (await flagsOn(["FF_MULTI_SHIPMENT"]))
      await expect(page.getByTestId("order-create-shipment")).toHaveText("Add Another Shipment");
    else await expect(page.getByTestId("order-create-shipment")).toHaveCount(0);
  });

  test("@WF-050 document locks (BR-ORD-34): Locked chip, a newer version, Replace and Delete once on an unlocked document", async ({
    page,
  }) => {
    test.skip(!(await flagsOn(["FF_ORDER_DOCUMENT_LOCKS"])), "FF_ORDER_DOCUMENT_LOCKS off in this run");
    test.setTimeout(150_000);
    const w = await orderWorld(token());
    const o = await makeOrder(w, "processing");
    const ownerId = (await db.user.findUniqueOrThrow({ where: { email: w.supplier.owner.email } })).id;
    // Three documents as SORD-08 leaves them: a locked PI, and a CI and a packing list Operations unlocked (AORD-09).
    const doc = (kind: "pi" | "ci" | "packing_list", fileName: string, locked: boolean) =>
      db.document.create({
        data: {
          ownerType: "order",
          ownerId: o.id,
          kind,
          fileName,
          sizeBytes: 2048,
          visibility: "private",
          uploadedById: ownerId,
          locked,
          ...(locked
            ? {}
            : { unlockedAt: new Date(), unlockReason: "Wrong file uploaded (fictional)" }),
        },
      });
    const pi = await doc("pi", `pi-${w.tok}.pdf`, true);
    const ci = await doc("ci", `ci-old-${w.tok}.pdf`, false);
    const pl = await doc("packing_list", `pl-${w.tok}.pdf`, false);
    await signInFresh(page, w.supplier.owner.email);
    await page.goto(path(o.publicId));
    const docs = page.getByTestId("order-documents");
    const row = (kind: string) => docs.locator(`li[data-kind="${kind}"]`);
    await expect(page.getByTestId("order-document-count")).toContainText("3 documents on this order");
    // A locked document shows "Locked" and offers no Delete / Replace.
    await expect(row("pi").getByTestId("document-locked")).toHaveText("Locked");
    await expect(row("pi").getByTestId("document-delete")).toHaveCount(0);
    await expect(row("pi").getByTestId("document-replace")).toHaveCount(0);
    await expect(row("ci").getByTestId("document-locked")).toHaveCount(0);
    await expect(row("ci").getByTestId("document-replace")).toBeVisible();
    await checkPage(page);

    // Replace (SORD-14): a confirm dialog with the new file; the old file leaves the history; the new one is locked.
    await row("ci").getByTestId("document-replace").click();
    const replace = page.getByRole("alertdialog", { name: "Replace Commercial invoice v1?" });
    await expect(replace).toContainText(`ci-old-${w.tok}.pdf`);
    await replace.getByTestId("document-replace-confirm").click();
    await expect(replace.getByText("Choose a PDF file to upload.")).toBeVisible();
    await chooseFileAndAwaitUpload(page, replace.locator('input[type="file"]'), pdfFile(`ci-new-${w.tok}.pdf`));
    await checkPage(page);
    await replace.getByTestId("document-replace-confirm").click();
    await expect(replace).toBeHidden();
    await expect(row("ci")).toContainText(`ci-new-${w.tok}.pdf`);
    await expect(row("ci")).not.toContainText(`ci-old-${w.tok}.pdf`);
    await expect(row("ci").getByTestId("document-locked")).toHaveText("Locked");
    await expect(row("ci").getByTestId("document-replace")).toHaveCount(0);
    await expect
      .poll(async () => (await db.document.findUniqueOrThrow({ where: { id: ci.id } })).deletedAt)
      .not.toBeNull();

    // Delete (SORD-13): a danger confirm; the document leaves the list for both parties.
    await row("packing_list").getByTestId("document-delete").click();
    const del = page.getByRole("alertdialog", { name: "Delete Packing list v1?" });
    await expect(del).toBeVisible();
    await checkPage(page);
    await del.getByRole("button", { name: "Delete Document" }).click();
    await expect(del).toBeHidden();
    await expect(row("packing_list")).toHaveCount(0);
    await expect(page.getByTestId("order-document-count")).toContainText("2 documents on this order");
    expect((await db.document.findUniqueOrThrow({ where: { id: pl.id } })).deletedAt).not.toBeNull();
    expect((await db.document.findUniqueOrThrow({ where: { id: pi.id } })).deletedAt).toBeNull();

    // A newer version of the locked PI needs no unlock (SORD-08); the old one stays in the history.
    const form = docs.getByRole("form", { name: "Add a document" });
    await form.getByRole("combobox", { name: "Document type" }).click();
    await page.getByRole("option", { name: "Proforma invoice", exact: true }).click();
    await chooseFileAndAwaitUpload(page, form.locator('input[type="file"]'), pdfFile(`pi-v2-${w.tok}.pdf`));
    await form.getByRole("button", { name: "Add Document" }).click();
    await expect(row("pi")).toContainText(`pi-v2-${w.tok}.pdf`);
    await expect(row("pi")).toContainText("Earlier versions (1)");
    await expect(page.getByTestId("order-document-count")).toContainText("3 documents on this order");
    const audits = await db.auditLog.findMany({ where: { entityId: o.id }, select: { action: true } });
    expect(audits.map((a) => a.action).sort()).toEqual(["order.document_added", "order.document_deleted", "order.document_replaced"]);
  });

  test("@WF-050 reject with a reason, late accept 409 shows the effective cancellation (D12), remind buyer", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const w = await orderWorld(token());
    const toReject = await makeOrder(w, "pending_supplier_acceptance");
    const late = await makeOrder(w, "pending_supplier_acceptance");
    const overdue = await makeOrder(w, "pending_supplier_acceptance", {
      deadline: new Date(Date.now() - HOUR),
    });
    const delivered = await makeOrder(w, "delivered", {
      deliveredAt: new Date(Date.now() - 4 * DAY),
    });
    await signInFresh(page, w.supplier.owner.email);

    // Reject: the reason is required (SORD-04).
    await page.goto(path(toReject.publicId));
    await actions(page).getByTestId("order-reject").click();
    const reject = page.getByRole("alertdialog", {
      name: new RegExp(`Reject order ${toReject.publicId}`),
    });
    await reject.getByRole("button", { name: "Reject Order" }).click();
    await expect(reject.getByRole("textbox", { name: /Reason/ })).toBeFocused();
    await reject
      .getByRole("textbox", { name: /Reason/ })
      .fill("We can't meet this quantity this month (fictional).");
    await checkPage(page);
    await reject.getByRole("button", { name: "Reject Order" }).click();
    await expect(reject).toBeHidden();
    await expect(status(page)).toContainText("Rejected");
    await expect(page.getByTestId("order-rejected")).toContainText(
      "We can't meet this quantity this month",
    );
    await expect(actions(page)).toHaveCount(0);
    expect((await orderRow(toReject.publicId)).rejectReason).toContain("can't meet this quantity");

    // Late accept (D12): the deadline passes while the page is open → 409 with effectiveStatus cancelled.
    await page.goto(path(late.publicId));
    await expect(actions(page).getByTestId("order-accept")).toBeVisible();
    await db.order.update({
      where: { publicId: late.publicId },
      data: { acceptanceDeadline: new Date(Date.now() - 60_000) },
    });
    await actions(page).getByTestId("order-accept").click();
    const accept = page.getByRole("alertdialog", {
      name: new RegExp(`Accept order ${late.publicId}`),
    });
    await accept.getByRole("button", { name: "Accept Order" }).click();
    await expect(notice(page)).toContainText("The acceptance deadline has passed");
    await expect(page.getByTestId("order-late-cancel")).toBeVisible();
    await expect(status(page)).toContainText("Cancelled — not accepted in time");
    await expect(page.getByTestId("order-accept")).toHaveCount(0);
    expect((await orderRow(late.publicId)).payments).toHaveLength(0);

    // An overdue order opens as cancelled, with no Accept / Reject.
    await page.goto(path(overdue.publicId));
    await expect(page.getByTestId("order-late-cancel")).toContainText("not accepted in time");
    await expect(page.getByTestId("order-accept")).toHaveCount(0);
    await expect(page.getByTestId("order-reject")).toHaveCount(0);
    await checkPage(page);

    // Delivered 4 days ago, not confirmed: Remind buyer (SORD-10).
    await page.goto(path(delivered.publicId));
    await expect(actions(page)).toContainText("Waiting for the buyer to confirm delivery");
    await actions(page).getByTestId("order-remind-buyer").click();
    await expect(notice(page)).toContainText("We reminded the buyer to confirm delivery");
    await checkPage(page);
  });

  test("@WF-050 roles: logistics cannot accept, sales marks ready, payment masked without finance, viewer read-only; other company and buyer denied", async ({
    page,
  }) => {
    test.setTimeout(150_000);
    const w = await orderWorld(token(), ["manager", "sales", "logistics", "finance", "viewer"]);
    const pending = await makeOrder(w, "pending_supplier_acceptance");
    const processing = await makeOrder(w, "processing");
    const accepted = await makeOrder(w, "pending_supplier_acceptance");
    const owner = await apiSession(w.supplier.owner.email);
    const ok = await owner.post(`/api/v1/supplier/orders/${accepted.publicId}/accept`, {
      headers: { "idempotency-key": crypto.randomUUID() },
      data: {},
    });
    expect(ok.status(), await ok.text()).toBe(200);
    await owner.dispose();

    // Manager decides: Accept and Reject offered.
    await signInFresh(page, w.supplier.members.manager!.email);
    await page.goto(path(pending.publicId));
    await expect(actions(page).getByTestId("order-accept")).toBeVisible();
    await expect(actions(page).getByTestId("order-reject")).toBeVisible();

    // Logistics: reads, no Accept / Reject; the API refuses accept (403).
    await switchTo(page, w.supplier.members.logistics!.email);
    await page.goto(path(pending.publicId));
    await expect(page.getByTestId("order-buyer-company")).toContainText(w.buyer.companyName);
    await expect(page.getByTestId("order-accept")).toHaveCount(0);
    await expect(page.getByTestId("order-reject")).toHaveCount(0);
    await checkPage(page);
    const denied = await page.request.post(`/api/v1/supplier/orders/${pending.publicId}/accept`, {
      headers: { ...originHeader(page), "idempotency-key": crypto.randomUUID() },
      data: {},
    });
    expect(denied.status()).toBe(403);

    // Logistics adds the shipping papers (T4-35b: UPL-01 `order_document` with supplier.shipments.write, SORD-08
    // kind → key rule): the form offers the shipping kinds only, and the packing list is listed with its download.
    await page.goto(path(accepted.publicId));
    const docs = page.getByTestId("order-documents");
    const form = docs.getByRole("form", { name: "Add a document" });
    await form.getByRole("combobox", { name: "Document type" }).click();
    await expect(page.getByRole("option", { name: "Packing list", exact: true })).toBeVisible();
    await expect(page.getByRole("option", { name: "Proforma invoice", exact: true })).toHaveCount(
      0,
    );
    await expect(page.getByRole("option", { name: "Commercial invoice", exact: true })).toHaveCount(
      0,
    );
    await page.getByRole("option", { name: "Packing list", exact: true }).click();
    await chooseFileAndAwaitUpload(page, form.locator('input[type="file"]'), pdfFile(`packing-${w.tok}.pdf`));
    await expect(form.getByText(`packing-${w.tok}.pdf uploaded.`)).toBeAttached();
    await form.getByRole("button", { name: "Add Document" }).click();
    const logisticsList = page.getByRole("list", { name: "Order documents" });
    await expect(logisticsList).toContainText("Packing list");
    await expect(
      logisticsList.getByRole("link", { name: new RegExp(`packing-${w.tok}\\.pdf$`) }),
    ).toBeVisible();
    await expect(page.getByTestId("order-document-count")).toContainText(
      "1 document on this order",
    );
    await checkPage(page);

    // Sales: marks a processing order ready (SORD-09).
    await switchTo(page, w.supplier.members.sales!.email);
    await page.goto(path(processing.publicId));
    await actions(page).getByTestId("order-mark-ready").click();
    await expect(status(page)).toContainText("Ready for Shipment");
    expect((await orderRow(processing.publicId)).status).toBe("ready_for_shipment");

    // Finance sees the payment amount; the Viewer sees it masked (BR-FIN-11) and has no actions or composer.
    await switchTo(page, w.supplier.members.finance!.email);
    await page.goto(path(accepted.publicId));
    await expect(page.getByTestId("order-payment-amount")).toContainText("$2,500.00");
    await switchTo(page, w.supplier.members.viewer!.email);
    await page.goto(path(accepted.publicId));
    await expect(page.getByTestId("order-payment")).toContainText("Awaiting Payment");
    await expect(page.getByTestId("order-payment-masked")).toBeVisible();
    await expect(page.getByTestId("order-items")).toContainText("$2,500.00");
    await expect(actions(page)).toHaveCount(0);
    // The Viewer lists and downloads the documents but has no add form.
    await expect(page.getByRole("list", { name: "Order documents" })).toContainText("Packing list");
    await expect(
      page.getByTestId("order-documents").getByRole("form", { name: "Add a document" }),
    ).toHaveCount(0);
    await expect(page.getByTestId("order-message-buyer")).toHaveCount(0);
    await expect(page.getByTestId("order-composer")).toContainText(
      "Your role can read this order but not message the buyer.",
    );
    await checkPage(page);

    // Another supplier's owner: not found (page and API).
    const other = await orderWorld(token());
    await switchTo(page, other.supplier.owner.email);
    await page.goto(path(pending.publicId));
    await expect(page.getByTestId("order-not-found")).toContainText("Order not found");
    await checkPage(page);
    expect((await page.request.get(`/api/v1/supplier/orders/${pending.publicId}`)).status()).toBe(
      404,
    );

    // Buyer-only user: the supplier portal denies.
    await page.context().clearCookies();
    await signIn(page, BUYER_OWNER);
    await page.goto(path(pending.publicId));
    await expect(page.getByTestId("permission-denied")).toBeVisible();
    await expect(page.getByTestId("order-detail")).toHaveCount(0);
  });

  test("@WF-050 loading, error with Try Again, not found", async ({ page }) => {
    const w = await orderWorld(token());
    const o = await makeOrder(w, "pending_supplier_acceptance");
    await signInFresh(page, w.supplier.owner.email);
    let mode: "slow" | "fail" | "pass" = "slow";
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const body = JSON.stringify({
      error: { code: "INTERNAL_ERROR", message: "x", requestId: "req_wf050" },
    });
    await page.route(`**/api/v1/supplier/orders/${o.publicId}`, async (route) => {
      if (mode === "slow") {
        await gate;
        return route.continue();
      }
      if (mode === "fail")
        return route.fulfill({ status: 500, contentType: "application/json", body });
      return route.continue();
    });
    await page.goto(path(o.publicId));
    await expect(page.getByRole("status").filter({ hasText: "Loading the order" })).toBeAttached();
    mode = "fail";
    release();
    await page.reload();
    const err = page.getByTestId("load-error");
    await expect(err).toContainText("We couldn't load this order");
    await expect(err).toContainText("req_wf050");
    await checkPage(page);
    mode = "pass";
    await err.getByRole("button", { name: /Try Again/ }).click();
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(o.publicId);
    await page.unroute(`**/api/v1/supplier/orders/${o.publicId}`);

    await page.goto("/supplier/orders/ORD-99999999");
    await expect(page.getByTestId("order-not-found")).toContainText("Order not found");
    await page.goto("/supplier/orders/not-an-id");
    await expect(page.getByTestId("order-not-found")).toContainText("Order not found");
    await expect(page.getByRole("link", { name: "Go to Orders" })).toBeVisible();
    await checkPage(page);
  });
});
